import { expect, test } from "vitest";
import { DiskBrakeWindow } from "./diskBrakeWindow";
import type { DiskFile } from "./diskOpenFiles";
import type { VolumeSpace } from "./diskVolumes";

const MIB = 1024 ** 2;
const volume: VolumeSpace = {
  device: 16777238n,
  freeBytes: 10_400 * MIB,
  totalBytes: 262_144 * MIB,
  mountIdentity: "work-volume",
  volumeIdentity: "b7db4d3eee69de9958f7429d0c8edc58fec8d635d9e8088803b9a5c5ad759cf139",
  location: { kind: "work-area" },
};
const log: DiskFile = {
  pid: 14410,
  program: "tail",
  path: "/work/installer/temp/build.log",
  device: volume.device,
  inode: 30899636n,
  sizeBytes: 72 * MIB,
  read: true,
  write: true,
};
const taskId = "installer";

function windowRun(
  free: readonly number[],
  sizes: readonly number[],
  allocated = sizes,
  writer = log,
  competingWriter?: DiskFile,
) {
  const window = new DiskBrakeWindow();
  return free.map((mib, index) => {
    const at = 15_000 * index;
    const falling = window.falling(at, [{ ...volume, freeBytes: mib * MIB }]);
    return window
      .observe(
        at,
        falling,
        [
          {
            ...writer,
            sizeBytes: (sizes[index] ?? 0) * MIB,
            allocatedBytes: (allocated[index] ?? 0) * MIB,
          },
          ...(competingWriter ? [competingWriter] : []),
        ],
        new Map([[writer.pid, taskId]]),
      )
      .map(({ path }) => path);
  });
}

// INF-7973's approved disk floor: the writer's own rate, not the volume's, establishes urgency.
test("a fast disk fall does not pause a slower writer and steady low space never pauses", () => {
  const falling = [10500, 10200, 9900, 9600, 9300, 9000, 8700, 8400, 8100, 7800, 7500];
  const slowerWriter = [72, 75, 78, 81, 84, 87, 90, 93, 96, 99, 102];
  const fastWriter = [72, 372, 672, 972, 1272, 1572, 1872, 2172, 2472, 2772, 3072];
  expect(windowRun(falling, slowerWriter).flat()).toEqual([]);
  expect(
    windowRun(
      falling.map(() => 7500),
      fastWriter,
    ).flat(),
  ).toEqual([]);
  expect(
    windowRun(
      falling,
      fastWriter,
      fastWriter.map(() => 72),
    ).flat(),
  ).toEqual([]);
  const allocationWithSparseExtension = [
    72, 372, 672, 972, 1272, 1272, 1572, 1872, 2172, 2472, 2772,
  ];
  const unevenAllocation = windowRun(falling, fastWriter, allocationWithSparseExtension);
  expect(unevenAllocation.slice(0, 10).flat()).toEqual([]);
  expect(unevenAllocation[10]).toEqual([log.path]);
  const qualified = windowRun(falling, fastWriter);
  expect(qualified.slice(0, 10).flat()).toEqual([]);
  expect(qualified[10]).toEqual([log.path]);
});

// INF-9163: every program writing the file must be the same task's; a co-writer that is no task's vetoes.
test("a co-writer that is no task's vetoes", () => {
  const falling = [10500, 10200, 9900, 9600, 9300, 9000, 8700, 8400, 8100, 7800, 7500];
  const fastWriter = [72, 372, 672, 972, 1272, 1572, 1872, 2172, 2472, 2772, 3072];
  const unowned = { ...log, pid: 14411, program: "tee", read: false };
  expect(windowRun(falling, fastWriter, fastWriter, log, unowned).flat()).toEqual([]);
  // The same co-writer only reading the file leaves every writer the task's.
  expect(
    windowRun(falling, fastWriter, fastWriter, log, { ...unowned, write: false }).at(-1),
  ).toEqual([log.path]);
});

/**
 * INF-7973's approved pause at the floor, as INF-9163 restated it for shared
 * output: below the floor while free space falls, the window names a file only
 * when every program holding it open to write is the same live task's, and only
 * once two things hold over the last two minutes: the file grew in length at
 * every reading while it stayed that task's, and the space allocated to it grew
 * by enough that, kept up, it would alone use the remaining space within 30
 * minutes. Length that grows without taking space meets the first and never the
 * second. Which programs hold it may change between readings.
 *
 * `ruleNames` restates that sentence over a whole generated history; the
 * window sees one reading at a time. Readings are whole MiB so the limit,
 * allocated growth times 15 equal to free space, is met exactly.
 */
const SEED = 7973;
const TROUBLE = [0, 0.02, 0.1];
const ROUNDS = 200;
const SEQUENCES = ROUNDS * TROUBLE.length;
const READINGS = 40;
const FLOOR_MIB = 10 * 1024;
const SCAN_MS = 15_000;

type Holder = { pid: number; write: boolean; owner: string | undefined };
type Reading = {
  at: number;
  mount: string;
  free: number;
  size: number;
  allocated: number | undefined;
  task: string;
  holders: Holder[];
};

/** A small deterministic generator (mulberry32): the same seed gives the same sequences. */
function generator(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    chance: (odds: number) => next() < odds,
    int: (below: number) => Math.floor(next() * below),
  };
}

/**
 * Scans 15 seconds apart starting on either side of the floor, with one to four
 * programs holding the file, as a load wrapper, its supervisor, a shell and a
 * follower do. `trouble` is how often a reading breaks one part of the rule: a
 * missed scan, free space holding or recovering, a file that stalls, shrinks or
 * grows without taking space, a remount, an unmeasured allocation, a holder that
 * only reads, a co-writer that is no task's or another task's, the task changing,
 * or the bottom writer replaced by a new program.
 */
function readings(random: ReturnType<typeof generator>, trouble: number): Reading[] {
  const history: Reading[] = [];
  let at = 0;
  let mount = 0;
  let free = 10_170 + 15 * random.int(12);
  let size = 72;
  let allocated = 72;
  let bottom = 14410;
  let task = 0;
  for (let index = 0; index < READINGS; index++) {
    at += random.chance(trouble / 2) ? 2 * SCAN_MS : SCAN_MS;
    if (random.chance(trouble / 4)) mount++;
    if (random.chance(trouble)) free += 15 * (1 + random.int(4));
    else if (!random.chance(trouble)) free -= 15 * (1 + random.int(3));
    if (random.chance(trouble)) {
      size = Math.ceil(size / 2);
      allocated = Math.min(allocated, size);
    } else if (!random.chance(trouble)) {
      const grown = 60 + random.int(60);
      size += grown;
      if (!random.chance(trouble)) allocated += grown;
    }
    if (random.chance(trouble / 4)) bottom++;
    if (random.chance(trouble / 4)) task++;
    const taskId = `task-${task}`;
    const holders: Holder[] = [];
    const count = 1 + random.int(4);
    for (let holder = 0; holder < count; holder++)
      holders.push({
        pid: holder === count - 1 ? bottom : 14000 + holder,
        write: holder === count - 1 || !random.chance(trouble / 2),
        owner: random.chance(trouble / 2)
          ? random.chance(0.5)
            ? undefined
            : `task-${task + 1}`
          : taskId,
      });
    history.push({
      at,
      mount: `mount-${mount}`,
      free,
      size,
      allocated: random.chance(trouble / 2) ? undefined : allocated,
      task: taskId,
      holders,
    });
  }
  return history;
}

function everyWriterTheTasks(reading: Reading): boolean {
  return reading.holders.every(({ write, owner }) => !write || owner === reading.task);
}

function ruleNames(history: readonly Reading[], now: Reading): "no" | "yes" | "at the limit" {
  const start = history.findIndex((reading) => reading.at === now.at - 2 * 60_000);
  const first = history[start];
  if (!first) return "no";
  let before = history[start - 1];
  for (const reading of history.slice(start, history.indexOf(now) + 1)) {
    if (!before) return "no";
    const fellBelowTheFloor =
      reading.at - before.at === SCAN_MS &&
      before.mount === reading.mount &&
      before.free < FLOOR_MIB &&
      reading.free < before.free;
    if (!fellBelowTheFloor || !everyWriterTheTasks(reading) || reading.allocated === undefined)
      return "no";
    if (reading !== first && (reading.task !== before.task || reading.size <= before.size))
      return "no";
    before = reading;
  }
  const taken = ((now.allocated ?? 0) - (first.allocated ?? 0)) * 15;
  if (taken === now.free) return "at the limit";
  return taken > now.free ? "yes" : "no";
}

test(`the window names a file for a pause exactly when the floor rule holds (${SEQUENCES} sequences of ${READINGS} readings, seed ${SEED})`, () => {
  const random = generator(SEED);
  const seen = { no: 0, yes: 0, "at the limit": 0 };
  let sequence = 0;
  for (let round = 0; round < ROUNDS; round++) {
    for (const trouble of TROUBLE) {
      sequence++;
      const history = readings(random, trouble);
      const window = new DiskBrakeWindow();
      for (const [index, reading] of history.entries()) {
        const falling = window.falling(reading.at, [
          { ...volume, mountIdentity: reading.mount, freeBytes: reading.free * MIB },
        ]);
        const files = reading.holders.map(
          ({ pid, write }): DiskFile => ({
            ...log,
            pid,
            write,
            sizeBytes: reading.size * MIB,
            allocatedBytes:
              write && reading.allocated !== undefined ? reading.allocated * MIB : undefined,
          }),
        );
        const owners = new Map<number, string>();
        for (const { pid, owner } of reading.holders) if (owner) owners.set(pid, owner);
        const named = window
          .observe(reading.at, falling, files, owners)
          .map(({ path, taskId }) => ({ path, taskId }));
        const rule = ruleNames(history, reading);
        seen[rule]++;
        expect(named, `sequence ${sequence}, reading ${index}`).toEqual(
          rule === "no" ? [] : [{ path: log.path, taskId: reading.task }],
        );
      }
    }
  }
  // The generated readings reach both sides of the rule and its limit.
  expect(Object.values(seen).every((count) => count > 0)).toBe(true);
});
