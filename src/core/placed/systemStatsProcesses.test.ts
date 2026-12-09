import { describe, expect, it } from "vitest";
import { linuxProcessTime, processesMetadataFromPs } from "./processResources";
import { processesFromSystemInformation } from "./windowsProcesses";

// The fields after the program's name, as /proc/PID/stat writes them: state,
// parent, group, session, tty, tty group, flags, four fault counts, user and
// system ticks, waited ticks, priority, nice, threads, interval, birth tick.
const STAT_TAIL = "S 1 123 123 0 -1 4194560 100 0 0 0 10 20 0 0 20 0 5 0 1000 0 0";

describe("a process's short name and thread count from the Linux table", () => {
  it("keeps the name inside the parentheses and field 20's thread count", () => {
    const time = linuxProcessTime(`123 (a (odd) name) ${STAT_TAIL}`, 100);
    expect(time).toMatchObject({ name: "a (odd) name", threads: 5 });
    expect(time?.cpuMs).toBe(300);
    expect(time?.started).toBe("linux:1000");
  });

  it("leaves a thread count outside the contract out instead of reporting it", () => {
    const time = linuxProcessTime(`123 (idle) ${STAT_TAIL.replace(" 5 ", " 0 ")}`, 100);
    expect(time?.threads).toBeUndefined();
  });
});

describe("a Mac's ps -M thread listing", () => {
  it("counts a process's lines as its threads and keeps the program's own last name", () => {
    const rows = processesMetadataFromPs(
      "  123 /usr/libexec/helper\n  123 /usr/libexec/helper\n  456 bar.app/Contents/MacOS/bar\n",
    );
    expect(rows?.get(123)).toEqual({ name: "helper", threads: 2 });
    expect(rows?.get(456)).toEqual({ name: "bar", threads: 1 });
  });

  it("refuses a line that is not a process number and a name", () => {
    expect(processesMetadataFromPs("  123 helper\nnot a row\n")).toBeNull();
    expect(processesMetadataFromPs("")).toBeNull();
  });
});

describe("a Windows program's name and thread count from the system table", () => {
  it("reads the name through its pointer inside the same buffer", () => {
    const buffer = Buffer.alloc(256);
    const address = 1_000n;
    buffer.writeUInt32LE(0, 0x00);
    buffer.writeUInt32LE(7, 0x04);
    buffer.writeUInt16LE(20, 0x38);
    buffer.writeUInt16LE(20, 0x3a);
    buffer.writeBigUInt64LE(address + 200n, 0x40);
    buffer.writeUInt32LE(123, 0x50);
    buffer.writeBigUInt64LE(0n, 0x58);
    buffer.writeBigUInt64LE(4_096n, 0x90);
    buffer.write("helper.exe", 200, "utf16le");

    const rows = processesFromSystemInformation(buffer, address);
    expect(rows).toHaveLength(1);
    expect(rows?.[0]).toMatchObject({
      pid: 123,
      threads: 7,
      name: "helper.exe",
      residentBytes: 4_096,
    });
  });

  it("leaves a thread count of 0 out instead of reporting it", () => {
    const buffer = Buffer.alloc(256);
    buffer.writeUInt32LE(0, 0x04);
    buffer.writeUInt32LE(9, 0x50);
    buffer.writeBigUInt64LE(4_096n, 0x90);
    const rows = processesFromSystemInformation(buffer, 1_000n);
    expect(rows?.[0]).toMatchObject({ pid: 9 });
    expect(rows?.[0]?.threads).toBeUndefined();
  });

  it("keeps a program whose name pointer does not land in the buffer", () => {
    const buffer = Buffer.alloc(256);
    buffer.writeUInt32LE(3, 0x04);
    buffer.writeUInt16LE(20, 0x38);
    buffer.writeBigUInt64LE(9_000n, 0x40);
    buffer.writeUInt32LE(9, 0x50);
    const rows = processesFromSystemInformation(buffer, 1_000n);
    expect(rows?.[0]).toMatchObject({ pid: 9, threads: 3 });
    expect(rows?.[0]?.name).toBeUndefined();
  });
});
