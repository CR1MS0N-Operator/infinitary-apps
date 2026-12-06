/**
 * How a custom connection's model checks share the server: Save's checks, the
 * first-launch gate's fresh check and the background checks after a
 * connection file or home change all run through `runCustomChecks`
 * (docs/custom-api.md, "Checking several models at once").
 */

import type { CustomApiFailureCategory } from "./customApi";

/** How many models are checked at once at an address elsewhere. */
export const CUSTOM_CHECKS_AT_ONCE = 4;
/**
 * The longest a rate-limit refusal is waited out before its model is tried
 * once more, and the wait when its Retry-After is missing or unreadable.
 */
export const CUSTOM_RATE_LIMIT_WAIT_MAX_MS = 60_000;

/**
 * Checks run one at a time against a server on this computer: it often
 * serves one request at a time, so a second check would only wait behind
 * the first and spend its own time limit there.
 */
export function customChecksAtOnce(network: "public" | "private" | "local"): number {
  return network === "local" ? 1 : CUSTOM_CHECKS_AT_ONCE;
}

/** One check's outcome, as its caller classifies it. */
export type CustomCheckAttempt<R> = {
  result: R;
  /**
   * Why this check might deserve one more try: the server refused for rate
   * limits, or the check ran past its own time limit.
   */
  retry?: { reason: "rate-limit"; afterMs?: number } | { reason: "timeout" };
  /** No further check starts once a result with `stop` is final, such as an address or key failure. */
  stop?: boolean;
};

/**
 * Which failed check deserves one more try: a refusal for rate limits, and a
 * check that ran past its time limit or went silent.
 */
export function customCheckRetry(failure: {
  category?: CustomApiFailureCategory;
  retryAfterMs?: number;
}): CustomCheckAttempt<unknown>["retry"] {
  if (failure.category === "rate-limit")
    return {
      reason: "rate-limit",
      ...(failure.retryAfterMs !== undefined ? { afterMs: failure.retryAfterMs } : {}),
    };
  if (failure.category === "timeout" || failure.category === "stalled")
    return { reason: "timeout" };
  return undefined;
}

export type CustomCheckPoolOptions<T, R> = {
  /** The most checks in flight at once before any rate-limit refusal. */
  atOnce: number;
  check: (item: T) => Promise<CustomCheckAttempt<R>>;
  /** Each model's final result, once, in the order they finish. */
  finished: (item: T, result: R) => void;
  /** Ends the run: no check starts after it, and a wait in progress ends at once. */
  signal?: AbortSignal;
  /** Waits out a rate-limit refusal; tests pass a clock of their own. */
  wait?: (ms: number, signal?: AbortSignal) => Promise<void>;
};

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
  });
}

/**
 * Checks each item, at most `atOnce` at a time, and reports each final result
 * once through `finished`.
 *
 * - A rate-limit refusal drops the rest of the run to one check at a time,
 *   waits as its Retry-After says (a minute at most, and when it names none) once the checks in flight
 *   end, then tries that item once more; its second refusal is final.
 * - A check that ran past its time limit while another check was in flight is
 *   tried once more alone, after every other item, before its result is final:
 *   the server may only have been slow from serving several at once.
 * - Once a result with `stop` is final, no check starts; checks in flight run
 *   to their end and still report. An item still owed its second try, such as
 *   one waiting to be tried alone, is then not reported.
 *
 * Resolves once nothing is in flight and nothing more will start; a check
 * or a `finished` that throws ends the run the same way, which then rejects
 * with its error.
 */
export function runCustomChecks<T, R>(
  items: readonly T[],
  options: CustomCheckPoolOptions<T, R>,
): Promise<void> {
  const wait = options.wait ?? sleep;
  const queue = [...items];
  // Refused for rate limits: tried again first, after the wait.
  const refused: T[] = [];
  // Timed out beside another check: tried again one at a time, after the rest.
  const alone: T[] = [];
  const triedAfterRefusal = new Set<T>();
  const triedAlone = new Set<T>();
  // Each running check's mark, set once another check runs beside it.
  const running = new Set<{ beside: boolean }>();
  let limit = Math.max(1, Math.floor(options.atOnce));
  let pendingWaitMs: number | undefined;
  let waiting = false;
  let stopped = false;
  let failed: { error: unknown } | undefined;
  return new Promise<void>((resolve, reject) => {
    const ended = () => stopped || failed !== undefined || options.signal?.aborted === true;
    const finish = () => (failed ? reject(failed.error) : resolve());
    const pump = () => {
      if (waiting) return;
      if (ended()) {
        if (running.size === 0) finish();
        return;
      }
      if (pendingWaitMs !== undefined) {
        // The server sees nothing more from this run until the wait has passed.
        if (running.size > 0) return;
        const ms = pendingWaitMs;
        pendingWaitMs = undefined;
        waiting = true;
        void wait(ms, options.signal).then(() => {
          waiting = false;
          pump();
        });
        return;
      }
      while (running.size < limit) {
        const next = refused.shift() ?? queue.shift();
        if (next === undefined) break;
        start(next, false);
      }
      if (running.size === 0) {
        const last = alone.shift();
        if (last !== undefined) start(last, true);
        else finish();
      }
    };
    const start = (item: T, solo: boolean) => {
      const mark = { beside: running.size > 0 };
      running.add(mark);
      if (running.size > 1) for (const other of running) other.beside = true;
      void options.check(item).then(
        (attempt) => {
          running.delete(mark);
          // A caller's `finished` that throws, such as a save that hit a full disk, ends
          // the run as a thrown check does, so the run's promise still settles.
          try {
            settle(item, attempt, mark.beside && !solo);
          } catch (error) {
            failed ??= { error };
          }
          pump();
        },
        (error: unknown) => {
          running.delete(mark);
          failed ??= { error };
          pump();
        },
      );
    };
    const settle = (item: T, attempt: CustomCheckAttempt<R>, beside: boolean) => {
      if (ended()) {
        options.finished(item, attempt.result);
        return;
      }
      const retry = attempt.retry;
      if (retry?.reason === "rate-limit" && !triedAfterRefusal.has(item)) {
        triedAfterRefusal.add(item);
        limit = 1;
        refused.push(item);
        const ms = Math.min(
          Math.max(0, retry.afterMs ?? CUSTOM_RATE_LIMIT_WAIT_MAX_MS),
          CUSTOM_RATE_LIMIT_WAIT_MAX_MS,
        );
        pendingWaitMs = Math.max(pendingWaitMs ?? 0, ms);
        return;
      }
      if (retry?.reason === "timeout" && beside && !triedAlone.has(item)) {
        triedAlone.add(item);
        alone.push(item);
        return;
      }
      options.finished(item, attempt.result);
      if (attempt.stop) stopped = true;
    };
    pump();
  });
}
