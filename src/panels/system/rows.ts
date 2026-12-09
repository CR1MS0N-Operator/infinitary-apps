import type {
  PanelComputerResources,
  PanelComputerSystemStats,
  PanelSystemStatsProcess,
} from "@infinitary/contracts";

/** How the process rows are ordered: the panel's own client-side choice. */
export type SystemSortKey = "cpu" | "ram" | "threads";

/** The rows shown with no filter by name: the compact panel's top few. */
export const SYSTEM_PANEL_TOP_COUNT = 5;

/**
 * The process rows to show: filtered by a case-insensitive name match when
 * the captain types one (every match, from the bounded rows the read
 * carries), otherwise the first few by the chosen sort. An unread CPU
 * figure sorts last, never as zero.
 */
export function visibleProcesses(
  processes: readonly PanelSystemStatsProcess[],
  sort: SystemSortKey,
  filter: string,
): PanelSystemStatsProcess[] {
  const needle = filter.trim().toLowerCase();
  const matched = needle
    ? processes.filter((process) => process.name.toLowerCase().includes(needle))
    : [...processes];
  matched.sort((a, b) => {
    const bySort =
      sort === "cpu"
        ? descending(a.cpuCores, b.cpuCores)
        : sort === "ram"
          ? b.residentBytes - a.residentBytes
          : b.threadCount - a.threadCount;
    return bySort !== 0 ? bySort : a.name.localeCompare(b.name);
  });
  return needle ? matched : matched.slice(0, SYSTEM_PANEL_TOP_COUNT);
}

function descending(a: number | undefined, b: number | undefined): number {
  if (a === undefined) return b === undefined ? 0 : 1;
  if (b === undefined) return -1;
  return b - a;
}

/** CPU busy share as a whole percent, from the resources cpu idle fraction. */
export function cpuPercent(idleFraction: number): number {
  return Math.round((1 - idleFraction) * 100);
}

/** Processor equivalents as the panel shows them: two decimals, trimmed. */
export function cpuCoresText(cpuCores: number | undefined): string | null {
  if (cpuCores === undefined) return null;
  return cpuCores.toFixed(2).replace(/\.?0+$/, "");
}

/** Bytes in the units the rail has room for: "8.4 GB", "820 MB", "12 KB". */
export function bytesText(bytes: number): string {
  const units = ["B", "KB", "MB", "GB", "TB"] as const;
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  if (unit === 0) return `${bytes} B`;
  const rounded = value >= 100 ? String(Math.round(value)) : value.toFixed(1).replace(/\.0$/, "");
  return `${rounded} ${units[unit]}`;
}

/** Load average to two decimals, or null where the computer reports none. */
export function loadText(loadAverage: number | undefined): string | null {
  return loadAverage === undefined ? null : loadAverage.toFixed(2);
}

/** Temperature in whole degrees, or null where the reading is unavailable. */
export function temperatureText(
  temperature: { status: "celsius"; celsius: number } | { status: "unavailable" },
): string | null {
  return temperature.status === "celsius" ? `${Math.round(temperature.celsius)} °C` : null;
}

/**
 * The computer to show: the picked one while the fleet still lists it,
 * else the first (the home computer, which the reads list first).
 */
export function pickedComputer<T extends { computerId: string | null }>(
  computers: readonly T[],
  pickedId: string | null,
): T | undefined {
  return computers.find((computer) => computer.computerId === pickedId) ?? computers[0];
}

/** The computers either read lists, home first, for the switcher. */
export function fleetOf(
  resources: PanelComputerResources | null,
  systemStats: PanelComputerSystemStats | null,
): { computerId: string | null; label: string }[] {
  const byId = new Map<string, { computerId: string | null; label: string }>();
  for (const computer of [...(resources?.computers ?? []), ...(systemStats?.computers ?? [])]) {
    byId.set(computer.computerId ?? "", {
      computerId: computer.computerId,
      label: computer.label,
    });
  }
  return [...byId.values()];
}
