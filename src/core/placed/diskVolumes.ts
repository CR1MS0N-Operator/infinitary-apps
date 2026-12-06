import { clearTimeout, setTimeout } from "node:timers";
import { Worker } from "node:worker_threads";
import type { DiskLocation } from "@shared/diskResources";
import { hostEnv } from "../hostEnv";
import { READ_VOLUME } from "./diskVolumeProbe";

export type VolumeSpace = {
  device: bigint;
  mountIdentity: string;
  volumeIdentity: string;
  freeBytes: number;
  totalBytes: number;
  location: DiskLocation;
};
export type VolumeRead = { volumes: VolumeSpace[]; incomplete: boolean };
export type DiskPath = { path: string; location: DiskLocation };
const DISK_READ_BUDGET_MS = 150;

export type PathReading = Omit<VolumeSpace, "location"> | null | undefined;
export type DiskDiscovery = (path: string) => Promise<PathReading>;

const VOLUME_WORKER_LIMIT = 8;
const VOLUME_STRANDED_LIMIT = 32;
const VOLUME_PROVEN_LIMIT = 32;

function readPath(path: string): Promise<PathReading> {
  return new Promise((resolve) => {
    const worker = new Worker(READ_VOLUME, { eval: true, workerData: path, env: hostEnv() });
    worker.unref();
    worker.once("message", resolve);
    worker.once("error", () => resolve(undefined));
    worker.once("exit", () => resolve(undefined));
  });
}

export class DiskVolumeReader {
  private readonly pending = new Map<string, "known" | "unknown">();
  private readonly known = new Set<string>();
  private readonly completed = new Map<string, { at: number; result: PathReading }>();
  private changed?: () => void;
  private next = 0;

  constructor(private readonly discover: DiskDiscovery = readPath) {}

  private start(path: string): void {
    this.pending.set(path, this.known.has(path) ? "known" : "unknown");
    void (this.known.has(path) ? readPath(path) : this.discover(path))
      .catch(() => undefined)
      .then((result) => {
        this.pending.delete(path);
        if (result && this.known.size < VOLUME_PROVEN_LIMIT) this.known.add(path);
        this.completed.set(path, { at: performance.now(), result });
        this.changed?.();
      });
  }

  async readFresh(entry: DiskPath): Promise<VolumeSpace | undefined> {
    if (this.pending.has(entry.path)) return;
    this.completed.delete(entry.path);
    return (await this.read([entry])).volumes[0];
  }

  async read(paths: readonly DiskPath[]): Promise<VolumeRead> {
    const unique = new Map<string, DiskPath>();
    for (const entry of paths) if (!unique.has(entry.path)) unique.set(entry.path, entry);
    for (const path of this.known) {
      if (!unique.has(path) && !this.pending.has(path)) this.known.delete(path);
    }
    const ordered = [...unique.values()];
    const at = performance.now();
    for (const [path, reading] of this.completed)
      if (!unique.has(path) || at - reading.at > DISK_READ_BUDGET_MS) this.completed.delete(path);
    await new Promise<void>((resolve) => {
      let cursor = this.next % (ordered.length || 1);
      let remaining = ordered.length;
      let outstanding = 0;
      const started = new Set<string>();
      const finish = () => {
        clearTimeout(timer);
        this.changed = undefined;
        resolve();
      };
      const advance = () => {
        for (const path of started) {
          if (this.pending.has(path)) continue;
          outstanding--;
          started.delete(path);
        }
        while (remaining > 0 && outstanding < VOLUME_WORKER_LIMIT) {
          const entry = ordered[cursor];
          cursor = (cursor + 1) % ordered.length;
          this.next = cursor;
          remaining--;
          if (!entry || this.pending.has(entry.path) || this.completed.has(entry.path)) continue;
          // An admitted path keeps its own slot; unidentified mounts cannot occupy it.
          if (
            !this.known.has(entry.path) &&
            [...this.pending.values()].filter((status) => status === "unknown").length >=
              VOLUME_STRANDED_LIMIT
          )
            continue;
          this.start(entry.path);
          started.add(entry.path);
          outstanding++;
        }
        if (!outstanding) finish();
      };
      const timer = setTimeout(finish, DISK_READ_BUDGET_MS);
      // Each worker owns one completion; timed-out rounds never subscribe to it again.
      this.changed = advance;
      advance();
    });
    const volumes = new Map<string, VolumeSpace>();
    let incomplete = false;
    for (const { path, location } of ordered) {
      const result = this.completed.get(path)?.result;
      this.completed.delete(path);
      if (result === undefined) incomplete = true;
      else if (result && !volumes.has(result.mountIdentity))
        volumes.set(result.mountIdentity, { ...result, location });
    }
    return { incomplete: incomplete || !volumes.size, volumes: [...volumes.values()] };
  }
}
