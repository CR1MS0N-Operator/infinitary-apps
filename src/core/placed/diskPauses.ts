import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { type DiskPause, diskPauseSchema } from "@shared/diskResources";
import type { ProgramOutcome } from "@shared/leftoverPrograms";
import { z } from "zod";
import { hostPlatform } from "../platform";
import { endHolder } from "./folderHolders";
import { type ProcessReading, readProcesses } from "./processResources";

const savedPause = diskPauseSchema.extend({
  pid: z.number().int().min(2),
  started: z.string().min(1),
  localFile: z.string().min(1),
  confirmed: z.boolean(),
});
type SavedPause = z.infer<typeof savedPause>;
const savedState = z.object({ records: z.array(savedPause), pending: z.array(diskPauseSchema) });
type SavedState = z.infer<typeof savedState>;

/** The signal is preceded by a durable intent so a restart never strands an unrecorded stop. */
export class DiskPauses {
  private readonly file: string;
  private readonly closing = new Set<string>();
  private readonly preparing = new Set<string>();
  private state: SavedState | undefined;

  constructor(dataDir: string) {
    this.file = join(dataDir, "disk", "paused.json");
    try {
      this.state = savedState.parse(JSON.parse(readFileSync(this.file, "utf8")));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT")
        this.state = { records: [], pending: [] };
    }
  }

  private save(next: SavedState): boolean {
    try {
      mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
      const pending = `${this.file}.next`;
      writeFileSync(pending, JSON.stringify(next), { mode: 0o600, flush: true });
      renameSync(pending, this.file);
      this.state = next;
      return true;
    } catch {
      return false;
    }
  }

  observed(): DiskPause[] {
    return (this.state?.pending ?? []).slice(0, 32);
  }

  acknowledge(ids: readonly string[]): void {
    const state = this.state;
    if (!ids.length || !state) return;
    const received = new Set(ids);
    const pending = state.pending.filter(({ id }) => !received.has(id));
    if (pending.length !== state.pending.length) this.save({ ...state, pending });
  }

  needsReconcile(): boolean {
    return !!this.state?.records.length;
  }

  reconcile(rows: readonly ProcessReading[] | null): void {
    const state = this.state;
    if (!rows || !state || !this.needsReconcile()) return;
    const pending = [...state.pending];
    let changed = false;
    const byPid = new Map(rows.map((row) => [row.pid, row]));
    const records = state.records.flatMap((record) => {
      if (this.closing.has(record.taskId) || this.preparing.has(record.id)) return [record];
      const row = byPid.get(record.pid);
      if (row?.started !== record.started || !row.stopped || row.exited) {
        changed = true;
        return [];
      }
      if (record.confirmed) return [record];
      changed = true;
      pending.push(diskPauseSchema.parse(record));
      return [{ ...record, confirmed: true }];
    });
    if (changed) this.save({ records, pending });
  }

  async pause(
    input: Omit<SavedPause, "id" | "at" | "confirmed">,
    verified: (pid: number, started: string) => Promise<boolean>,
  ): Promise<boolean> {
    const state = this.state;
    if (
      !state ||
      this.closing.has(input.taskId) ||
      state.records.some(({ pid, started }) => pid === input.pid && started === input.started)
    )
      return false;
    const candidate = savedPause.safeParse({
      ...input,
      id: randomUUID(),
      at: Date.now(),
      confirmed: false,
    });
    if (!candidate.success) return false;
    const record = candidate.data;
    if (!this.save({ ...state, records: [...state.records, record] })) return false;
    this.preparing.add(record.id);
    const matches = await verified(record.pid, record.started).catch(() => false);
    this.preparing.delete(record.id);
    const current = this.state;
    if (
      !current ||
      this.closing.has(record.taskId) ||
      !current.records.some(({ id }) => id === record.id)
    )
      return false;
    const removeIntent = () =>
      this.save({ ...current, records: current.records.filter(({ id }) => id !== record.id) });
    if (!matches) {
      removeIntent();
      return false;
    }
    try {
      process.kill(record.pid, "SIGSTOP");
    } catch {
      removeIntent();
      return false;
    }
    this.save({
      records: current.records.map((row) =>
        row.id === record.id ? { ...record, confirmed: true } : row,
      ),
      pending: [...current.pending, diskPauseSchema.parse(record)],
    });
    return true;
  }

  async end(taskId: string, graceMs?: number): Promise<ProgramOutcome[]> {
    if (hostPlatform() !== "darwin") return [];
    this.closing.add(taskId);
    try {
      const records = this.state?.records.filter((record) => record.taskId === taskId);
      if (!records?.length) return [];
      const needsBirth = records.some(
        (record) => !record.confirmed && !this.preparing.has(record.id),
      );
      const rows = needsBirth ? await readProcesses() : null;
      const recovered: DiskPause[] = [];
      const outcomes = await Promise.all(
        records.map((record): ProgramOutcome | Promise<ProgramOutcome> => {
          const holder = { pid: record.pid, name: record.program, started: record.started };
          if (this.preparing.has(record.id)) return { ...holder, outcome: "gone" };
          if (!record.confirmed) {
            if (!rows) return { ...holder, outcome: "survived" };
            const row = rows.find(({ pid }) => pid === record.pid);
            if (row?.started !== record.started || !row.stopped || row.exited)
              return { ...holder, outcome: "gone" };
            recovered.push(diskPauseSchema.parse(record));
          }
          return endHolder(holder, {
            continueAfterTerm: true,
            ...(graceMs !== undefined ? { graceMs } : {}),
          });
        }),
      );
      const ended = new Set(
        records.filter((_, index) => outcomes[index]?.outcome !== "survived").map(({ id }) => id),
      );
      if (this.state && (ended.size || recovered.length)) {
        const confirmed = new Set(recovered.map(({ id }) => id));
        this.save({
          records: this.state.records
            .filter(({ id }) => !ended.has(id))
            .map((row) => (confirmed.has(row.id) ? { ...row, confirmed: true } : row)),
          pending: [...this.state.pending, ...recovered],
        });
      }
      return outcomes;
    } finally {
      this.closing.delete(taskId);
    }
  }
}

const computers = new Map<string, DiskPauses>();

export function diskPausesAt(dataDir: string): DiskPauses {
  let pauses = computers.get(dataDir);
  if (!pauses) {
    pauses = new DiskPauses(dataDir);
    computers.set(dataDir, pauses);
  }
  return pauses;
}
