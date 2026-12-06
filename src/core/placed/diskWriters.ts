import { descendsFrom, type ProcessReading } from "./processResources";

/**
 * The writers of one file that the disk pause stops and the warning names: each
 * running writer that started no other running writer of it. Programs above the
 * one producing the bytes, such as a load wrapper, its supervisor and the shell
 * that redirected the output, only hold the same descriptor and wait on it.
 * Undefined when the table cannot answer: a writer missing from it, or a broken
 * walk between two running writers.
 */
export function deepestWriters(
  writers: Iterable<number>,
  processes: readonly ProcessReading[],
): number[] | undefined {
  const byPid = new Map(processes.map((row) => [row.pid, row]));
  const running: number[] = [];
  for (const pid of new Set(writers)) {
    const row = byPid.get(pid);
    if (!row) return undefined;
    if (!row.exited && !row.stopped) running.push(pid);
  }
  const chosen: number[] = [];
  for (const pid of running) {
    let above = false;
    for (const other of running) {
      if (other === pid) continue;
      const under = descendsFrom(other, pid, byPid);
      if (under === undefined) return undefined;
      above ||= under;
    }
    if (!above) chosen.push(pid);
  }
  return chosen;
}
