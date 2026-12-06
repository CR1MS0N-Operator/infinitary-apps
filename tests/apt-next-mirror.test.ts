import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { hostEnv } from "../src/core/hostEnv";
import { scratchDir } from "./helpers/scratchDirs";

// alpha.102's Ubuntu 26.04 container check ran on a runner hosted in AWS, and
// apt fetched from that runner's own mirror at 72-145 kB/s seven times, which
// held the alpha 133 minutes: apt's mirror method moves on only when a mirror
// fails. scripts/apt-next-mirror.sh drops a mirror that answers slowly.

// A mirror list as scripts/linux-store-case.sh writes it on such a runner.
const EC2 = "http://us-west-2.ec2.archive.ubuntu.com/ubuntu/";
const AZURE = "http://azure.archive.ubuntu.com/ubuntu/";
const ARCHIVE = "http://archive.ubuntu.com/ubuntu/";
const listOf = (mirrors: string[]) =>
  mirrors.map((mirror, index) => `${mirror}\tpriority:${index + 1}\n`).join("");

// Each test runs the helper for a few seconds of real time: its fastest
// measured run took 4.1 s (docs/test-cohorts.md, "A budget").
vi.setConfig({ testTimeout: 25_000 });

// The helper's window and floor, shortened so a test takes seconds.
const WINDOW = 2;
const FLOOR_KIB = 256;

type Pace = { kibPerSecond: number; seconds: number; status?: number };

/**
 * Runs the helper on `apt-get update` with a stand-in apt-get that writes
 * into the folder's partial downloads at the pace `paces` names for whichever
 * mirror heads the list, then exits with that pace's status.
 */
async function fetchWith(mirrors: string[], paces: Record<string, Pace>) {
  const root = scratchDir("inf-apt-next-mirror-");
  const bin = join(root, "bin");
  const folder = join(root, "apt");
  const calls = join(root, "calls");
  mkdirSync(bin);
  mkdirSync(join(folder, "archives", "partial"), { recursive: true });
  mkdirSync(join(folder, "lists", "partial"), { recursive: true });
  writeFileSync(join(folder, "mirrors.txt"), listOf(mirrors));
  writeFileSync(calls, "");
  writeFileSync(
    join(bin, "apt-get"),
    [
      "#!/bin/bash",
      'first="$(head -n 1 "$FOLDER/mirrors.txt" | cut -f 1)"',
      'echo "apt-get $* from $first" >> "$CALLS"',
      'pace="$(printf "%s\\n" "$PACES" | awk -v m="$first" \'$1 == m { print $2, $3, $4 }\')"',
      'read -r kib seconds status <<<"$pace"',
      "for ((s = 0; s < seconds; s++)); do",
      '  head -c $((kib * 1024)) /dev/zero >> "$FOLDER/lists/partial/$RANDOM"',
      "  sleep 1",
      "done",
      'exit "$status"',
    ].join("\n"),
    { mode: 0o755 },
  );
  const child = spawn("bash", ["scripts/apt-next-mirror.sh", folder, "update", "-qq"], {
    env: {
      ...hostEnv(),
      PATH: `${bin}:${hostEnv().PATH}`,
      FOLDER: folder,
      CALLS: calls,
      PACES: Object.entries(paces)
        .map(
          ([mirror, pace]) => `${mirror} ${pace.kibPerSecond} ${pace.seconds} ${pace.status ?? 0}`,
        )
        .join("\n"),
      APT_MIRROR_WINDOW_SECONDS: String(WINDOW),
      APT_MIRROR_FLOOR_KIB: String(FLOOR_KIB),
    },
  });
  let stderr = "";
  child.stderr.on("data", (piece) => {
    stderr += piece;
  });
  const status = await new Promise<number | null>((done) => child.on("close", done));
  return {
    status,
    stderr,
    calls: readFileSync(calls, "utf8").trim().split("\n"),
    list: readFileSync(join(folder, "mirrors.txt"), "utf8"),
  };
}

it("moves to the next mirror when the one in use sends less than the floor", async () => {
  const result = await fetchWith([EC2, AZURE, ARCHIVE], {
    [EC2]: { kibPerSecond: 16, seconds: 30 },
    [AZURE]: { kibPerSecond: 4096, seconds: 1 },
  });
  expect(result.status).toBe(0);
  expect(result.calls).toEqual([
    `apt-get update -qq from ${EC2}`,
    `apt-get update -qq from ${AZURE}`,
  ]);
  expect(result.list).toBe(`${AZURE}\tpriority:2\n${ARCHIVE}\tpriority:3\n`);
  expect(result.stderr).toContain(`${EC2} sent`);
});

it("keeps a mirror that sends faster than the floor, however long the download", async () => {
  const result = await fetchWith([AZURE, ARCHIVE], {
    [AZURE]: { kibPerSecond: 1024, seconds: 3 },
  });
  expect(result.status).toBe(0);
  expect(result.calls).toEqual([`apt-get update -qq from ${AZURE}`]);
  expect(result.list).toBe(listOf([AZURE, ARCHIVE]));
});

it("waits on the last mirror however slow it is, since there is nothing to move to", async () => {
  const result = await fetchWith([ARCHIVE], {
    [ARCHIVE]: { kibPerSecond: 16, seconds: 3 },
  });
  expect(result.status).toBe(0);
  expect(result.calls).toEqual([`apt-get update -qq from ${ARCHIVE}`]);
  expect(result.list).toBe(listOf([ARCHIVE]));
});

it("answers apt-get's own failure without moving on", async () => {
  const result = await fetchWith([AZURE, ARCHIVE], {
    [AZURE]: { kibPerSecond: 0, seconds: 0, status: 100 },
  });
  expect(result.status).toBe(100);
  expect(result.calls).toEqual([`apt-get update -qq from ${AZURE}`]);
  expect(result.list).toBe(listOf([AZURE, ARCHIVE]));
});
