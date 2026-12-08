import {
  type ComputerSystemStatsView,
  RESOURCE_READ_TIMEOUT_MS,
  SYSTEM_STATS_DEMAND_LEASE_MS,
  SYSTEM_STATS_MAX_AGE_MS,
  SYSTEM_STATS_ORDER,
  SYSTEM_STATS_REFRESH_MS,
  type SystemStatsReading,
  systemStatsReadingSchema,
} from "@shared/resources";
import { contractChange, listsChange } from "../connection/contractChanges";
import type { WorkDevices } from "./workDevices";

const SYSTEM_STATS_CHANGE = contractChange("computer-system-stats");

type Held = { reading: SystemStatsReading; started: number };

/**
 * The System stats readings of the computers that run work, demand-leased
 * the way the resource feed is (src/core/placed/computerResourceFeed.ts):
 * a catalog read renews the lease, one shared loop asks each computer, and
 * every finished round is pushed whole. No history or persistence belongs
 * here: the readings are observations. The load average, process list and
 * temperature themselves are read on each computer by the system sampler
 * (src/core/helper/run.ts answers it unavailable until it lands), injected for
 * the home and asked of a work computer over the system-stats order, which
 * only a computer listing `computer-system-stats` is sent.
 */
export class ComputerSystemStatsFeed {
  private demandedUntil = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly held = new Map<string | null, Held>();
  private readonly refreshing = new Map<string | null, Promise<void>>();
  private stopped = false;

  constructor(
    private readonly options: {
      /** Home first, then paired work computers; never control-only devices. */
      computers: () => { computerId: string | null; label: string }[];
      /** The home's own sampler; absent until one is wired, when the home reads unavailable. */
      local?: () => Promise<SystemStatsReading>;
      work: Pick<WorkDevices, "ask" | "inReach" | "version" | "onWorkDevice">;
      emit: (view: ComputerSystemStatsView) => void;
      now?: () => number;
    },
  ) {
    // A connection's end invalidates what its computer last answered: a late
    // reply from before it never populates the new connection's reading.
    options.work.onWorkDevice(({ deviceId }) => {
      this.held.delete(deviceId);
    });
  }

  /** A catalog read is a bounded lease, renewed while a subscriber is present. */
  read(): ComputerSystemStatsView {
    if (!this.stopped) {
      this.demandedUntil = this.now() + SYSTEM_STATS_DEMAND_LEASE_MS;
      if (!this.timer) this.tick();
    }
    return this.snapshot();
  }

  snapshot(): ComputerSystemStatsView {
    return {
      computers: this.options.computers().map((computer) => ({
        ...computer,
        reading: this.reading(computer.computerId),
      })),
    };
  }

  dispose(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }

  private reading(computerId: string | null): SystemStatsReading {
    const held = this.held.get(computerId);
    if (!held) return this.seed(computerId);
    const ageMs = this.now() - held.started;
    if (ageMs < 0 || ageMs > SYSTEM_STATS_MAX_AGE_MS)
      return { status: "unknown", reason: "unavailable" };
    return held.reading;
  }

  /** What a computer reads before its first answer. */
  private seed(computerId: string | null): SystemStatsReading {
    return this.unavailable(computerId) ?? { status: "unknown", reason: "unavailable" };
  }

  /**
   * The reasons a computer cannot answer, in the order `ComputerResources`
   * reads them: a connection that is down is out of reach, and only a heard
   * computer whose version lacks the change is unsupported (its build is old).
   */
  private unavailable(computerId: string | null): SystemStatsReading | null {
    if (computerId !== null && !this.options.work.inReach(computerId))
      return { status: "unknown", reason: "out-of-reach" };
    if (computerId !== null && !this.supports(computerId))
      return { status: "unknown", reason: "unsupported" };
    return null;
  }

  /** The gate of `computer-system-stats.md`: an older computer is never sent the order. */
  private supports(computerId: string): boolean {
    return listsChange(this.options.work.version(computerId)?.changes, SYSTEM_STATS_CHANGE);
  }

  private tick(): void {
    this.timer = undefined;
    if (!this.demanded()) return;
    this.publish();
    void this.refresh().finally(() => {
      if (!this.stopped && this.demanded()) this.publish();
    });
    this.timer = setTimeout(() => this.tick(), SYSTEM_STATS_REFRESH_MS);
    this.timer.unref();
  }

  private async refresh(): Promise<void> {
    await Promise.all(
      this.options.computers().map(({ computerId }) => {
        if (this.refreshing.has(computerId)) return undefined;
        const reading = this.ask(computerId).finally(() => {
          this.refreshing.delete(computerId);
        });
        this.refreshing.set(computerId, reading);
        return reading;
      }),
    );
  }

  private async ask(computerId: string | null): Promise<void> {
    const started = this.now();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      const answer = await Promise.race([
        this.askOne(computerId),
        new Promise<never>((_, refuse) => {
          timeout = setTimeout(() => refuse(new Error("timeout")), RESOURCE_READ_TIMEOUT_MS);
          timeout.unref();
        }),
      ]);
      const parsed = systemStatsReadingSchema.safeParse(answer);
      if (!parsed.success) {
        this.held.set(computerId, {
          reading: { status: "unknown", reason: "unavailable" },
          started,
        });
        return;
      }
      this.held.set(computerId, { reading: parsed.data, started });
    } catch {
      this.held.set(computerId, { reading: { status: "unknown", reason: "unavailable" }, started });
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  }

  private askOne(computerId: string | null): Promise<unknown> {
    if (computerId === null) {
      if (!this.options.local) return Promise.resolve({ status: "unknown", reason: "unavailable" });
      return this.options.local();
    }
    const unavailable = this.unavailable(computerId);
    if (unavailable) return Promise.resolve(unavailable);
    return this.options.work.ask(computerId, SYSTEM_STATS_ORDER, []);
  }

  private publish(): void {
    this.options.emit(this.snapshot());
  }

  private demanded(): boolean {
    return !this.stopped && this.now() < this.demandedUntil;
  }

  private now(): number {
    return (this.options.now ?? (() => performance.now()))();
  }
}
