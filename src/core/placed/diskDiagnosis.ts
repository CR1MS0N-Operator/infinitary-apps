import type { DiskGrowth } from "@shared/diskResources";
import {
  type DiskTaskFolders,
  diskFolders,
  type FolderSize,
  readDiskFolderSizes,
} from "./diskFolders";
import {
  type DiskFrame,
  folderGrowth,
  type GrowthOnVolume,
  type OwnedDiskFile,
  openFileGrowth,
  ownedDiskFiles,
} from "./diskGrowth";
import { readDiskOpenFiles } from "./diskOpenFiles";
import type { ProcessReading } from "./processResources";

const OPEN_INTERVAL = 30_000;
const FOLDER_INTERVAL = 60_000;
const DIAGNOSIS_LIMIT = 110_000;

export type DiskProcesses = {
  processes: readonly ProcessReading[];
  owners: ReadonlyMap<number, string>;
};

export type DiskProcessSource = DiskProcesses | (() => Promise<DiskProcesses>);

type Ready = { growth: DiskGrowth[]; ready: boolean };

/** Diagnoses off the resource request path; sampling and work placement do not wait for a scan. */
export class DiskDiagnosis {
  private files: DiskFrame<OwnedDiskFile> | undefined;
  private pending: Promise<void> | undefined;
  private lastScan = -Infinity;
  private readonly since = new Map<bigint, number>();
  private readonly results = new Map<bigint, Ready>();
  private readonly folders = new Map<bigint, DiskFrame<FolderSize>>();

  forget(device: bigint): void {
    this.since.delete(device);
    this.results.delete(device);
    this.folders.delete(device);
    if (this.files)
      this.files.entries = this.files.entries.filter((entry) => entry.device !== device);
  }

  sample(
    at: number,
    falling: ReadonlyMap<bigint, number>,
    tasks: readonly DiskTaskFolders[],
    processes: DiskProcessSource,
  ): void {
    for (const device of this.since.keys()) {
      if (falling.has(device)) continue;
      this.forget(device);
    }
    for (const device of falling.keys()) {
      if (!this.since.has(device)) this.since.set(device, at);
    }
    if (!falling.size) {
      this.files = undefined;
      return;
    }
    if (this.pending || at - this.lastScan < OPEN_INTERVAL) return;
    this.lastScan = at;
    this.pending = this.scan(at, falling, tasks, processes)
      .catch(() => undefined)
      .finally(() => {
        this.pending = undefined;
      });
  }

  read(device: bigint, at: number): Ready {
    const result = this.results.get(device);
    const since = this.since.get(device);
    return {
      growth: result?.growth ?? [],
      ready: result?.ready === true || since === undefined || at - since >= DIAGNOSIS_LIMIT,
    };
  }

  private async scan(
    at: number,
    falling: ReadonlyMap<bigint, number>,
    tasks: readonly DiskTaskFolders[],
    source: DiskProcessSource,
  ): Promise<void> {
    const active = (device: bigint) => (this.since.get(device) ?? Infinity) <= at;
    const { processes, owners } = typeof source === "function" ? await source() : source;
    const [folders, openFiles] = await Promise.all([
      diskFolders(tasks),
      readDiskOpenFiles(processes),
    ]);
    const frame = {
      at,
      processes,
      entries: ownedDiskFiles(openFiles, processes, owners, folders).filter(
        ({ device }) => falling.has(device) && active(device),
      ),
    };
    const previous = this.files;
    const fileGrowth =
      previous && at - previous.at <= OPEN_INTERVAL * 2 ? openFileGrowth(previous, frame) : [];
    this.files = frame;
    const due = new Set<bigint>();
    for (const [device, fallPerMinute] of falling) {
      if (!active(device)) continue;
      const growth = topGrowth(device, fileGrowth);
      const explained = fileGrowth.reduce(
        (sum, row) => sum + (row.device === device ? row.growth.growthBytesPerMinute : 0),
        0,
      );
      if (explained > 0 && explained >= fallPerMinute / 2) {
        this.results.set(device, { ready: true, growth });
        this.folders.delete(device);
      } else {
        const old = this.folders.get(device);
        const result = this.results.get(device);
        this.results.set(device, { ready: result?.ready === true, growth });
        if (!old || at - old.at >= FOLDER_INTERVAL) due.add(device);
      }
    }
    if (!due.size) return;
    const sizes = await readDiskFolderSizes(folders, due);
    for (const device of due) {
      if (!active(device)) continue;
      const before = this.folders.get(device);
      const next = { at, entries: sizes.filter((folder) => folder.device === device) };
      this.folders.set(device, next);
      if (!before) continue;
      const open = fileGrowth.filter((row) => row.device === device);
      const fallback = folderGrowth(before, next).filter(
        ({ growth }) =>
          !open.some(
            (row) =>
              row.growth.kind === "task-file" &&
              growth.kind === "task-folder" &&
              row.growth.taskId === growth.taskId &&
              row.growth.root === growth.root,
          ),
      );
      this.results.set(device, { ready: true, growth: topGrowth(device, [...open, ...fallback]) });
    }
  }
}

function topGrowth(device: bigint, rows: readonly GrowthOnVolume[]): DiskGrowth[] {
  return rows
    .filter((row) => row.device === device)
    .map(({ growth }) => growth)
    .sort((left, right) => right.growthBytesPerMinute - left.growthBytesPerMinute)
    .slice(0, 8);
}
