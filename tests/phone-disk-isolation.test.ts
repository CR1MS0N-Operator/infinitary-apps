import { type DiskPath, DiskVolumeReader, type VolumeRead } from "@core/placed/diskVolumes";
import { expect, test, vi } from "vitest";
import { startPhoneHome } from "./helpers/phoneHome";
import { scratchDir } from "./helpers/scratchDirs";

// INF-9469 (grounded in INF-9298): the phone test home must never read the host
// computer's real disk, or a filling CI disk raises a disk warning whose frames
// reset ReadOnlySession's stuck-read clock during testAReadNeverAnsweredIsStillCut.
// Budget: one local home boot plus one 5 s idle disk poll (IDLE_DISK_INTERVAL_MS).
test("the phone test home never discovers real disk volumes on idle polls", async () => {
  vi.stubEnv("PI_OFFLINE", "1");
  for (const name of [
    "INFINITARY_CONNECTION_LOOPBACK_PORT",
    "INFINITARY_DNS_SD",
    "INFINITARY_GOOGLE_URL",
    "INFINITARY_PUSH_RELAY_URL",
  ])
    vi.stubEnv(name, process.env[name]);

  let observed:
    | { reader: DiskVolumeReader; paths: readonly DiskPath[]; read: VolumeRead }
    | undefined;
  const originalRead = DiskVolumeReader.prototype.read;
  const readSpy = vi.spyOn(DiskVolumeReader.prototype, "read").mockImplementation(async function (
    this: DiskVolumeReader,
    entries: readonly DiskPath[],
  ) {
    const read = await originalRead.call(this, entries);
    observed ??= { reader: this, paths: entries, read };
    return read;
  });

  const home = await startPhoneHome(scratchDir("infinitary-phone-disk-isolation-"));
  try {
    await expect.poll(() => observed, { timeout: 10_000, interval: 100 }).toBeDefined();
    if (!observed) throw new Error("Expected an idle disk poll reading");
    expect(observed.read.volumes).toEqual([]);
    // A second read on the same reader proves no path became "known" and fell back to readPath.
    const secondRead = await originalRead.call(observed.reader, observed.paths);
    expect(secondRead.volumes).toEqual([]);
  } finally {
    readSpy.mockRestore();
    await home.close();
    vi.unstubAllEnvs();
  }
}, 15_000);
