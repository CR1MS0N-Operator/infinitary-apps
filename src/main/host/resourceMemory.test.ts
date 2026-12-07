import { describe, expect, it } from "vitest";
import {
  LINUX_PSI_CRITICAL_FULL_AVG10,
  LINUX_PSI_WARNING_FULL_AVG10,
  linuxPressureFromPsi,
  macPagesFromVmStat,
  macPressureFromSysctl,
  memoryPressureStandIn,
  withMacMemoryFacts,
} from "./resourceMemory";

/**
 * INF-213: the 4:10:05 PM vm_stat of this MacBook, page size 16 KiB as vm_stat
 * prints it. The saved sample omitted that header line; the parser reads it.
 */
const MACBOOK_VM_STAT = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                                    15979.
Pages active:                                 566399.
Pages inactive:                               553134.
Pages speculative:                             13408.
Pages wired down:                             223532.
Pages purgeable:                               18976.
File-backed pages:                            265899.
`;

const electron = {
  totalBytes: 24 * 1024 ** 3,
  freeBytes: 15_979 * 16_384,
  purgeableBytes: 18_976 * 16_384,
  fileBackedBytes: 265_899 * 16_384,
};

describe("macOS memory facts from the real 4:10:05 PM reading", () => {
  it("reads inactive and speculative pages, and keeps Electron's facts when the system read fails", () => {
    expect(macPagesFromVmStat(MACBOOK_VM_STAT)).toEqual({
      inactiveBytes: 553_134 * 16_384,
      speculativeBytes: 13_408 * 16_384,
    });
    expect(macPressureFromSysctl("1\n")).toBe("normal");
    expect(macPressureFromSysctl("2")).toBe("warning");
    expect(macPressureFromSysctl("4")).toBe("critical");
    expect(macPressureFromSysctl("8")).toBe("critical");
    expect(withMacMemoryFacts(electron, null)).toEqual(electron);
    expect(
      withMacMemoryFacts(electron, {
        inactiveBytes: 553_134 * 16_384,
        speculativeBytes: 13_408 * 16_384,
        memoryPressure: "normal",
      }).inactiveBytes,
    ).toBe(553_134 * 16_384);
  });
});

// Intent: INF-2108. A journey on a loaded Mac reads the level its launch
// stands in, never that Mac's own, which woke its first mate mid-test.
describe("a stood-in memory pressure level", () => {
  it("replaces macOS's level in a development run, and never in a packaged build", () => {
    const env = { INFINITARY_MEMORY_PRESSURE: "normal" };
    expect(memoryPressureStandIn(env, false)).toBe("normal");
    expect(memoryPressureStandIn({ INFINITARY_MEMORY_PRESSURE: " warning\n" }, false)).toBe(
      "warning",
    );
    expect(memoryPressureStandIn(env, true)).toBeUndefined();
    expect(memoryPressureStandIn({}, false)).toBeUndefined();
    expect(memoryPressureStandIn({ INFINITARY_MEMORY_PRESSURE: "2" }, false)).toBeUndefined();
  });
});

/**
 * The kernel's pressure stall text as `/proc/pressure/memory` printed it on
 * the Linux machine that reported the missed pressure (INA2-90's evidence:
 * some avg300 near 12.9 percent sustained while the app read nothing). The
 * quiet sample is this computer at rest; the loaded one is that reading.
 */
const LINUX_PSI_QUIET = `some avg10=0.00 avg60=0.03 avg300=0.18 total=1042489491
full avg10=0.00 avg60=0.02 avg300=0.11 total=838560325
`;
const LINUX_PSI_LOADED = `some avg10=14.20 avg60=13.02 avg300=12.90 total=982211445
full avg10=9.87 avg60=8.44 avg300=7.91 total=650133762
`;

// Intent: INA2-90's approved plan, part linux-memory-pressure. Linux's kernel
// pressure level feeds the same normal, warning and critical contract macOS's
// level does, so the load line pauses and memory warnings open on Linux.
describe("Linux memory pressure from the kernel's pressure stall text", () => {
  const psi = (fullAvg10: number) =>
    `some avg10=0.00 avg60=0.00 avg300=0.00 total=1\nfull avg10=${fullAvg10.toFixed(2)} avg60=0.00 avg300=0.00 total=1\n`;

  it("reads a quiet machine as normal and a stalled one by its full ten-second average", () => {
    expect(linuxPressureFromPsi(LINUX_PSI_QUIET)).toBe("normal");
    // The loaded sample's full avg10 of 9.87 sits in the warning band.
    expect(linuxPressureFromPsi(LINUX_PSI_LOADED)).toBe("warning");
    expect(linuxPressureFromPsi(psi(LINUX_PSI_WARNING_FULL_AVG10))).toBe("warning");
    expect(linuxPressureFromPsi(psi(LINUX_PSI_WARNING_FULL_AVG10 - 0.01))).toBe("normal");
    expect(linuxPressureFromPsi(psi(LINUX_PSI_CRITICAL_FULL_AVG10))).toBe("critical");
    expect(linuxPressureFromPsi(psi(LINUX_PSI_CRITICAL_FULL_AVG10 + 5))).toBe("critical");
  });

  it("ignores the some average, which one large allocation raises on a healthy machine", () => {
    // some avg10 at 40 with full at zero: tasks are waiting, but never all at once.
    expect(
      linuxPressureFromPsi(
        "some avg10=40.00 avg60=0.00 avg300=0.00 total=1\nfull avg10=0.00 avg60=0.00 avg300=0.00 total=1\n",
      ),
    ).toBe("normal");
  });

  it("says nothing for a text with no full average, never a guessed normal", () => {
    expect(linuxPressureFromPsi("")).toBeNull();
    expect(linuxPressureFromPsi("some avg10=1.00 avg60=0.00 avg300=0.00 total=1\n")).toBeNull();
    expect(
      linuxPressureFromPsi("full avg10=not-a-number avg60=0.00 avg300=0.00 total=1\n"),
    ).toBeNull();
  });
});
