import type { DiskFile } from "./diskOpenFiles";
import type { VolumeSpace } from "./diskVolumes";

export const DISK_BRAKE_FLOOR_BYTES = 10 * 1024 ** 3;
export const DISK_BRAKE_SCAN_MS = 15_000;
const DISK_BRAKE_WINDOW_MS = 2 * 60_000;
const DISK_BRAKE_HORIZON_MS = 30 * 60_000;
const DISK_BRAKE_SCAN_GAP_MS = 20_000;

type Point = { at: number; bytes: number; allocated: number };
/** A file the window names: not a program, since its holders may change between readings. */
export type BrakeFile = {
  device: bigint;
  inode: bigint;
  path: string;
  taskId: string;
  sizeBytes: number;
  allocatedBytes: number;
};
type FileHistory = { file: BrakeFile; points: Point[] };

export function unambiguousVolumes(volumes: readonly VolumeSpace[]): Map<bigint, VolumeSpace> {
  const found = new Map<bigint, VolumeSpace>();
  const ambiguous = new Set<bigint>();
  for (const volume of volumes) {
    const { device, mountIdentity } = volume;
    if (ambiguous.has(device)) continue;
    const previous = found.get(device);
    if (previous && previous.mountIdentity !== mountIdentity) {
      ambiguous.add(device);
      found.delete(device);
    } else found.set(device, volume);
  }
  return found;
}

/** Evidence is continuous only while the mount, inode and the one task owning every writer stay the same. */
export class DiskBrakeWindow {
  private readonly histories = new Map<string, FileHistory>();
  private previous = new Map<bigint, VolumeSpace>();
  private at = -Infinity;

  constructor(private readonly floorBytes = DISK_BRAKE_FLOOR_BYTES) {}

  resetFile(device: bigint, inode: bigint): void {
    this.histories.delete(`${device}:${inode}`);
  }

  resetVolume(device: bigint): void {
    this.previous.delete(device);
    for (const [key, { file }] of this.histories)
      if (file.device === device) this.histories.delete(key);
  }

  falling(at: number, volumes: readonly VolumeSpace[]): Map<bigint, VolumeSpace> {
    const fresh = unambiguousVolumes(volumes);
    if (at <= this.at || at - this.at > DISK_BRAKE_SCAN_GAP_MS) {
      this.previous.clear();
      this.histories.clear();
    }
    const falling = new Map<bigint, VolumeSpace>();
    for (const [device, volume] of fresh) {
      const old = this.previous.get(device);
      if (
        old?.mountIdentity === volume.mountIdentity &&
        old.freeBytes < this.floorBytes &&
        volume.freeBytes < old.freeBytes
      )
        falling.set(device, volume);
      else if (
        !old ||
        old.mountIdentity !== volume.mountIdentity ||
        volume.freeBytes >= this.floorBytes ||
        volume.freeBytes >= old.freeBytes
      ) {
        for (const [key, history] of this.histories)
          if (history.file.device === device) this.histories.delete(key);
      }
    }
    this.previous = fresh;
    this.at = at;
    return falling;
  }

  /** `owners` names the live task of each program a task owns; any other program is no task's. */
  observe(
    at: number,
    falling: ReadonlyMap<bigint, VolumeSpace>,
    files: readonly DiskFile[],
    owners: ReadonlyMap<number, string>,
  ): BrakeFile[] {
    const held = new Map<string, DiskFile[]>();
    for (const file of files) {
      if (!falling.has(file.device)) continue;
      const key = `${file.device}:${file.inode}`;
      held.set(key, [...(held.get(key) ?? []), file]);
    }
    for (const key of this.histories.keys()) if (!held.has(key)) this.histories.delete(key);
    const candidates: BrakeFile[] = [];
    for (const [key, holders] of held) {
      const writers = holders.filter(({ write }) => write);
      const tasks = new Set(writers.map(({ pid }) => owners.get(pid)));
      const [taskId] = tasks;
      const volume = falling.get(holders[0]?.device ?? -1n);
      let measured: DiskFile | undefined;
      for (const writer of writers)
        if (
          writer.allocatedBytes !== undefined &&
          (measured?.allocatedBytes === undefined ||
            measured.allocatedBytes < writer.allocatedBytes)
        )
          measured = writer;
      const allocated = measured?.allocatedBytes;
      if (!measured || allocated === undefined || tasks.size !== 1 || !taskId || !volume) {
        this.histories.delete(key);
        continue;
      }
      const sizeBytes = Math.max(...holders.map((holder) => holder.sizeBytes));
      const file: BrakeFile = {
        device: measured.device,
        inode: measured.inode,
        path: measured.path,
        taskId,
        sizeBytes,
        allocatedBytes: allocated,
      };
      const previous = this.histories.get(key);
      const last = previous?.points.at(-1);
      const points =
        previous?.file.taskId === taskId &&
        last &&
        at > last.at &&
        at - last.at <= DISK_BRAKE_SCAN_GAP_MS &&
        sizeBytes > last.bytes
          ? previous.points
          : [];
      points.push({ at, bytes: sizeBytes, allocated });
      const cutoff = at - DISK_BRAKE_WINDOW_MS;
      while ((points[1]?.at ?? Infinity) <= cutoff) points.shift();
      this.histories.set(key, { file, points });
      const [first, next] = points;
      if (!first || !next || first.at > cutoff) continue;
      const fraction = (cutoff - first.at) / (next.at - first.at);
      const atCutoff = first.allocated + (next.allocated - first.allocated) * fraction;
      if ((allocated - atCutoff) * DISK_BRAKE_HORIZON_MS >= volume.freeBytes * DISK_BRAKE_WINDOW_MS)
        candidates.push(file);
    }
    return candidates;
  }
}
