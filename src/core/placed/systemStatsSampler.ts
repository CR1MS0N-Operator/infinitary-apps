import { readdir, readFile } from "node:fs/promises";
import { loadavg } from "node:os";
import { join } from "node:path";
import {
  SYSTEM_STATS_MAX_AGE_MS,
  SYSTEM_STATS_TOP_PROCESSES,
  type SystemStatsProcess,
  type SystemStatsReading,
} from "@shared/resources";
import { hostPlatform } from "../platform";
import {
  type ProcessMetadata,
  type ProcessReading,
  readProcesses,
  readProcessMetadata,
} from "./processResources";

/** Degrees Celsius, or an explicit unavailable: never 0 to stand for unknown. */
export type TemperatureReading = { status: "celsius"; celsius: number } | { status: "unavailable" };

/** A sensor reading outside this is not a computer's temperature, such as an unset register. */
const PLAUSIBLE_TEMPERATURE = { min: -40, max: 150 };

export type SystemStatsSamplerOptions = {
  /** The process table, read once per sample (`readProcesses`). */
  processes?: () => Promise<ProcessReading[] | null>;
  /** Where a process table carries no name or thread count, such as a Mac's (`readProcessMetadata`). */
  metadata?: (pids: readonly number[]) => Promise<Map<number, ProcessMetadata>>;
  /**
   * The one-minute load average. Returning undefined means this computer
   * reports none: omitted from the reading rather than shown as a real 0.
   */
  loadAverage?: () => number | undefined;
  /** The platform the live load reader checks; injected so tests can stand on Windows. */
  platform?: NodeJS.Platform;
  /** Best-effort temperature (`readTemperature`). */
  temperature?: () => Promise<TemperatureReading>;
  /** Monotonic, so a clock correction cannot make an old baseline look recent. */
  now?: () => number;
};

/**
 * One computer's system reading for the System stats feed: load average,
 * process count, its hottest processes by processor use, and best-effort
 * temperature. It keeps no history: the last process table is held only to
 * turn the next one's cumulative processor time into a share of the elapsed
 * window, as `ResourceSampler` does, and nothing is written anywhere.
 *
 * Simultaneous readers share one pending read. A process's processor use is
 * omitted, never guessed, when there is no recent earlier reading of the same
 * process birth to subtract from.
 */
export class SystemStatsSampler {
  private pending: Promise<SystemStatsReading> | undefined;
  private baseline: { rows: ProcessReading[]; at: number } | undefined;

  constructor(private readonly options: SystemStatsSamplerOptions = {}) {}

  /** One bounded sample, shared by every reader at this moment. */
  read(): Promise<SystemStatsReading> {
    if (this.pending) return this.pending;
    const pending = this.sample().finally(() => {
      if (this.pending === pending) this.pending = undefined;
    });
    this.pending = pending;
    return pending;
  }

  private now(): number {
    return (this.options.now ?? (() => performance.now()))();
  }

  private async sample(): Promise<SystemStatsReading> {
    let rows: ProcessReading[] | null;
    try {
      rows = await (this.options.processes ?? readProcesses)();
    } catch {
      rows = null;
    }
    if (!rows) return { status: "unknown", reason: "unavailable" };

    const at = this.now();
    const previous = this.baseline;
    this.baseline = { rows, at };
    // Two cadence rounds is the same freshness line a reading is held to: an
    // older baseline would spread minutes of processor time over a share that
    // reads as current use.
    const elapsed = previous ? at - previous.at : -1;
    const window = elapsed > 0 && elapsed <= SYSTEM_STATS_MAX_AGE_MS ? elapsed : undefined;
    const before = new Map((previous?.rows ?? []).map((row) => [row.pid, row]));

    const ranked = rows.map((row) => {
      const earlier = before.get(row.pid);
      const delta =
        window !== undefined &&
        earlier?.started === row.started &&
        earlier.cpuMs !== undefined &&
        row.cpuMs !== undefined
          ? row.cpuMs - earlier.cpuMs
          : undefined;
      return {
        row,
        cpuCores:
          delta !== undefined && delta >= 0 && window !== undefined ? delta / window : undefined,
      };
    });
    // Hottest first; resident bytes break a tie, then the name so the order is stable.
    ranked.sort(
      (a, b) =>
        (b.cpuCores ?? -1) - (a.cpuCores ?? -1) ||
        b.row.residentBytes - a.row.residentBytes ||
        (a.row.name ?? "").localeCompare(b.row.name ?? ""),
    );
    const top = ranked.slice(0, SYSTEM_STATS_TOP_PROCESSES);

    // A Mac's ps table carries no name or thread count, so those few rows are
    // asked for by number. Linux and Windows already carried both.
    const missing = top
      .filter(({ row }) => !row.name || row.threads === undefined)
      .map(({ row }) => row.pid);
    const metadata =
      missing.length > 0
        ? await (this.options.metadata ?? readProcessMetadata)(missing).catch(
            () => new Map<number, ProcessMetadata>(),
          )
        : new Map<number, ProcessMetadata>();

    const topProcesses: SystemStatsProcess[] = [];
    for (const { row, cpuCores } of top) {
      const extra = metadata.get(row.pid);
      const name = row.name ?? extra?.name;
      const threadCount = row.threads ?? extra?.threads;
      // A row with no name or thread count is left out rather than filled with a made-up one.
      if (!name || threadCount === undefined) continue;
      topProcesses.push({
        name,
        threadCount,
        ...(cpuCores === undefined ? {} : { cpuCores }),
        residentBytes: row.residentBytes,
      });
    }

    let temperature: TemperatureReading = { status: "unavailable" };
    try {
      temperature = await (this.options.temperature ?? readTemperature)();
    } catch {
      temperature = { status: "unavailable" };
    }
    const load = systemLoadAverage(
      this.options.loadAverage,
      this.options.platform ?? hostPlatform(),
    );
    return {
      status: "sampled",
      ...(load === undefined ? {} : { loadAverage: load }),
      processCount: rows.length,
      topProcesses,
      temperature,
    };
  }
}

/**
 * The one-minute load average, clamped. Windows reports no load average, so
 * there is no figure to read and the field stays absent.
 */
export function systemLoadAverage(
  read: (() => number | undefined) | undefined,
  platform: NodeJS.Platform,
): number | undefined {
  if (platform === "win32") return undefined;
  const load = (read ?? (() => loadavg()[0]))();
  return load !== undefined && Number.isFinite(load)
    ? Math.min(Math.max(load, 0), 65_536)
    : undefined;
}

/**
 * The hottest unprivileged sensor on Linux, from `/sys/class/thermal` and
 * `/sys/class/hwmon`; unavailable elsewhere. A Mac's temperature needs
 * `powermetrics` as root (or IOKit native code) and Windows' thermal zones
 * usually need an administrator, so neither is read here: an honest
 * unavailable beats a privileged read the app does not have.
 */
export async function readTemperature(): Promise<TemperatureReading> {
  if (hostPlatform() !== "linux") return { status: "unavailable" };
  const found = (await linuxTemperatures()).filter(
    (celsius) => celsius >= PLAUSIBLE_TEMPERATURE.min && celsius <= PLAUSIBLE_TEMPERATURE.max,
  );
  if (found.length === 0) return { status: "unavailable" };
  return { status: "celsius", celsius: Math.round(Math.max(...found) * 10) / 10 };
}

async function linuxTemperatures(): Promise<number[]> {
  const found: number[] = [];
  const list = async (dir: string): Promise<string[]> => {
    try {
      return await readdir(dir);
    } catch {
      return [];
    }
  };
  // Both files report millidegrees Celsius.
  const millidegrees = async (path: string): Promise<void> => {
    try {
      const value = Number((await readFile(path, "utf8")).trim());
      if (Number.isFinite(value)) found.push(value / 1000);
    } catch {
      // A sensor that went away between the listing and its read is simply absent.
    }
  };
  for (const zone of await list("/sys/class/thermal")) {
    if (/^thermal_zone\d+$/.test(zone))
      await millidegrees(join("/sys/class/thermal", zone, "temp"));
  }
  for (const hwmon of await list("/sys/class/hwmon")) {
    if (!/^hwmon\d+$/.test(hwmon)) continue;
    for (const file of await list(join("/sys/class/hwmon", hwmon))) {
      if (/^temp\d+_input$/.test(file)) await millidegrees(join("/sys/class/hwmon", hwmon, file));
    }
  }
  return found;
}
