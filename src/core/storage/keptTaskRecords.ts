import type { AppDatabase } from "./db";
import { prepared } from "./statements";
import type { TaskRecord } from "./taskRecordTypes";

/**
 * How many closed tasks the kept copy holds beside the live ones, the most
 * recently read last: about the live set's size again on today's record, so
 * a closed blocker, basis or parent read every pass stays built (INF-8306).
 */
export const KEPT_CLOSED = 256;

/**
 * Each task record `TaskStore` built, kept between reads until a write names
 * its task (docs/task-record.md, "The kept copy"): every live task's, and the
 * most recently read closed ones up to `KEPT_CLOSED`.
 *
 * The copy is only as current as the drops it hears, so there is one per
 * connection (`of`): every `TaskWriter` on it drops each task its committed
 * change names, building a `TaskService` drops everything
 * (`TaskStore.interruptLeftRunning`), and `current()` drops everything once
 * another connection has committed
 * (SQLite's `PRAGMA data_version`, which moves only for another connection's
 * commit). It is never read or filled inside a transaction: a record built
 * there may hold rows a rollback takes back.
 */
export class KeptTaskRecords {
  private static readonly copies = new WeakMap<AppDatabase, KeptTaskRecords>();

  /** This connection's kept copy, shared by every store and writer on it. */
  static of(db: AppDatabase): KeptTaskRecords {
    let copy = KeptTaskRecords.copies.get(db);
    if (!copy) {
      copy = new KeptTaskRecords(db);
      KeptTaskRecords.copies.set(db, copy);
    }
    return copy;
  }

  private readonly live = new Map<string, TaskRecord>();
  /** Insertion order is read order: a hit moves its record to the end. */
  private readonly closed = new Map<string, TaskRecord>();
  private version: number | undefined;

  constructor(private readonly db: AppDatabase) {}

  /**
   * Whether the copy may serve and keep records now: outside any
   * transaction, and after dropping everything if another connection has
   * committed since the last look.
   */
  current(): boolean {
    if (this.db.inTransaction) return false;
    // i18n-exempt: SQL, never shown to a person
    const version = prepared(this.db, "PRAGMA data_version").pluck().get() as number;
    if (version !== this.version) {
      this.forgetAll();
      this.version = version;
    }
    return true;
  }

  get(id: string): TaskRecord | undefined {
    const live = this.live.get(id);
    if (live) return live;
    const closed = this.closed.get(id);
    if (!closed) return undefined;
    this.closed.delete(id);
    this.closed.set(id, closed);
    return closed;
  }

  /** Keeps a record built outside any transaction; `freeze` deep-freezes it (strict mode). */
  keep(record: TaskRecord, freeze: boolean): TaskRecord {
    const kept = freeze ? frozen(record) : record;
    this.live.delete(record.id);
    this.closed.delete(record.id);
    if (record.status === "open" || record.status === "active") {
      this.live.set(record.id, kept);
      return kept;
    }
    this.closed.set(record.id, kept);
    if (this.closed.size > KEPT_CLOSED) {
      const oldest = this.closed.keys().next().value;
      if (oldest !== undefined) this.closed.delete(oldest);
    }
    return kept;
  }

  forget(ids: Iterable<string>): void {
    for (const id of ids) {
      this.live.delete(id);
      this.closed.delete(id);
    }
  }

  forgetAll(): void {
    this.live.clear();
    this.closed.clear();
  }
}

function freezeDeep<T>(value: T): T {
  if (value === null || typeof value !== "object" || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor && "value" in descriptor) freezeDeep(descriptor.value);
  }
  return value;
}

/**
 * The record frozen through every nested object. Its delivery facts are
 * composed on first read (`onFirstRead` in taskRecords.ts), so freezing
 * them here would decode every kept record's evidence: the field is given a
 * getter that freezes what the composed getter answers instead, and its
 * setter, which redefines the field, then throws on the frozen record.
 */
function frozen(record: TaskRecord): TaskRecord {
  const delivery = Object.getOwnPropertyDescriptor(record, "delivery");
  if (delivery?.get) {
    const compose = delivery.get;
    Object.defineProperty(record, "delivery", {
      configurable: true,
      enumerable: true,
      get: () => freezeDeep(compose.call(record)),
      set: delivery.set,
    });
  }
  return freezeDeep(record);
}
