import { describe, expect, it } from "vitest";
import {
  CUSTOM_CHECKS_AT_ONCE,
  CUSTOM_RATE_LIMIT_WAIT_MAX_MS,
  type CustomCheckAttempt,
  customChecksAtOnce,
  runCustomChecks,
} from "./customCheckPool";

// INF-8364's plan, part 2: Save's checks, the first-launch gate's fresh check
// and the background checks run up to four models at once, one at a time at
// an address on this computer; a rate-limit refusal drops the run to one at a
// time and waits Retry-After (at most 60 seconds) before its model is tried
// once more; a model that timed out while others ran is tried once more alone.

/** mulberry32, as tests/helpers/seededRandom.ts, which this side's project cannot import. */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pickFrom = <T>(next: () => number, items: readonly T[]): T =>
  items[Math.floor(next() * items.length)] as T;

type Outcome = "pass" | "fail" | "stop" | "rate-limit" | "timeout";
type Script = { outcomes: Outcome[]; afterMs?: number };

const attemptOf = (outcome: Outcome, afterMs?: number): CustomCheckAttempt<Outcome> => ({
  result: outcome,
  ...(outcome === "stop" ? { stop: true } : {}),
  ...(outcome === "rate-limit"
    ? { retry: { reason: "rate-limit" as const, ...(afterMs !== undefined ? { afterMs } : {}) } }
    : {}),
  ...(outcome === "timeout" ? { retry: { reason: "timeout" as const } } : {}),
});

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

type Event =
  | { kind: "start"; item: string; attempt: number; running: number; at: number }
  | { kind: "end"; item: string; attempt: number; outcome: Outcome; at: number }
  | { kind: "wait"; ms: number; at: number }
  | { kind: "finished"; item: string; result: Outcome; at: number };

/**
 * Runs the real pool against scripted checks that end in an order `pick`
 * chooses, and a clock that moves only when a wait ends.
 */
async function simulate(
  scripts: Record<string, Script>,
  atOnce: number,
  pick: (count: number) => number,
) {
  const events: Event[] = [];
  let now = 0;
  const pending: { end: () => void }[] = [];
  const attempts = new Map<string, number>();
  let running = 0;
  const done = runCustomChecks<string, Outcome>(Object.keys(scripts), {
    atOnce,
    check: (item) => {
      const attempt = (attempts.get(item) ?? 0) + 1;
      attempts.set(item, attempt);
      running += 1;
      events.push({ kind: "start", item, attempt, running, at: now });
      const script = scripts[item] as Script;
      const outcome = script.outcomes[attempt - 1] ?? "pass";
      return new Promise<CustomCheckAttempt<Outcome>>((resolve) => {
        pending.push({
          end: () => {
            running -= 1;
            events.push({ kind: "end", item, attempt, outcome, at: now });
            resolve(attemptOf(outcome, script.afterMs));
          },
        });
      });
    },
    finished: (item, result) => events.push({ kind: "finished", item, result, at: now }),
    wait: (ms) =>
      new Promise((resolve) => {
        pending.push({
          end: () => {
            now += ms;
            events.push({ kind: "wait", ms, at: now });
            resolve();
          },
        });
      }),
  });
  let settled = false;
  void done.then(() => {
    settled = true;
  });
  await flush();
  while (pending.length) {
    const [next] = pending.splice(pick(pending.length), 1);
    next?.end();
    await flush();
  }
  expect(settled).toBe(true);
  return events;
}

/** The checks of one item, in order, with the outcome each came to. */
function attemptsOf(events: Event[], item: string) {
  return events.filter(
    (event): event is Extract<Event, { kind: "end" }> =>
      event.kind === "end" && event.item === item,
  );
}

/** Whether another check was in flight at any moment during this one. */
function ranBeside(events: Event[], item: string, attempt: number): boolean {
  const from = events.findIndex(
    (event) => event.kind === "start" && event.item === item && event.attempt === attempt,
  );
  const to = events.findIndex(
    (event) => event.kind === "end" && event.item === item && event.attempt === attempt,
  );
  const open = new Set<string>();
  for (const [index, event] of events.entries()) {
    if (index > to) break;
    const key =
      event.kind === "start" || event.kind === "end" ? `${event.item}#${event.attempt}` : "";
    if (event.kind === "start") open.add(key);
    if (index >= from && open.size > 1) return true;
    if (event.kind === "end") open.delete(key);
  }
  return false;
}

/** The wait a refusal asks for, from the rule: Retry-After, at most 60 seconds, and 60 when it names none. */
const waitFor = (afterMs: number | undefined) => Math.min(Math.max(0, afterMs ?? 60_000), 60_000);

function checkRules(events: Event[], scripts: Record<string, Script>, atOnce: number) {
  const items = Object.keys(scripts);
  const starts = events.filter(
    (event): event is Extract<Event, { kind: "start" }> => event.kind === "start",
  );
  const finished = events.filter(
    (event): event is Extract<Event, { kind: "finished" }> => event.kind === "finished",
  );
  // No more checks in flight than the limit.
  for (const start of starts) expect(start.running).toBeLessThanOrEqual(atOnce);
  // Once a refusal for rate limits has come back, no check runs beside another.
  const firstRefusal = events.findIndex(
    (event) => event.kind === "end" && event.outcome === "rate-limit",
  );
  if (firstRefusal >= 0)
    for (const start of events.slice(firstRefusal))
      if (start.kind === "start") expect(start.running).toBe(1);
  // No wait is longer than a minute.
  for (const event of events)
    if (event.kind === "wait") expect(event.ms).toBeLessThanOrEqual(60_000);
  // Each item is reported at most once.
  for (const item of items)
    expect(finished.filter((event) => event.item === item).length).toBeLessThanOrEqual(1);
  const stopAt = events.findIndex((event) => event.kind === "finished" && event.result === "stop");
  // After a stopping result, no check starts.
  if (stopAt >= 0) expect(events.slice(stopAt).some((event) => event.kind === "start")).toBe(false);
  for (const item of items) {
    const tries = attemptsOf(events, item);
    // One more try follows a refusal for rate limits, and one more a time-out beside
    // another check; nothing else.
    const refusals = tries.slice(0, -1).filter((end) => end.outcome === "rate-limit");
    const slow = tries
      .slice(0, -1)
      .filter((end) => end.outcome === "timeout" && ranBeside(events, item, end.attempt));
    expect(refusals.length).toBeLessThanOrEqual(1);
    expect(slow.length).toBeLessThanOrEqual(1);
    if (tries.length) expect(tries.length).toBe(1 + refusals.length + slow.length);
    for (const end of tries.slice(0, -1)) {
      const next = starts.find((event) => event.item === item && event.attempt === end.attempt + 1);
      const between = events.slice(events.indexOf(end), next ? events.indexOf(next) : undefined);
      if (end.outcome === "rate-limit") {
        // The refused model is tried again only after a wait of at least what it asked for.
        const waited = between
          .filter((event): event is Extract<Event, { kind: "wait" }> => event.kind === "wait")
          .reduce((sum, event) => sum + event.ms, 0);
        expect(waited).toBeGreaterThanOrEqual(waitFor(scripts[item]?.afterMs));
      } else {
        // A model tried alone has no other check beside it.
        expect(next?.running).toBe(1);
        expect(ranBeside(events, item, end.attempt + 1)).toBe(false);
      }
    }
    const report = finished.find((event) => event.item === item);
    if (report) {
      // What is reported is the outcome of its last check.
      expect(report.result).toBe(tries.at(-1)?.outcome);
      // It is reported as rate-limited or too slow only when no other try was owed.
      const last = tries.at(-1);
      if (stopAt < 0 && last?.outcome === "rate-limit") expect(refusals.length).toBe(1);
      if (stopAt < 0 && last?.outcome === "timeout" && ranBeside(events, item, last.attempt))
        expect(slow.length).toBe(1);
    }
  }
  // Without a stop, every item is reported.
  if (stopAt < 0) expect(finished.map((event) => event.item).sort()).toEqual([...items].sort());
}

describe("runCustomChecks", () => {
  it("checks four models at once at an address elsewhere and one at a time on this computer", () => {
    expect(CUSTOM_CHECKS_AT_ONCE).toBe(4);
    expect(customChecksAtOnce("public")).toBe(4);
    expect(customChecksAtOnce("private")).toBe(4);
    expect(customChecksAtOnce("local")).toBe(1);
  });

  it("keeps four checks in flight and starts the next as each ends", async () => {
    const scripts = Object.fromEntries(
      ["a", "b", "c", "d", "e", "f"].map((id) => [id, { outcomes: ["pass" as const] }]),
    );
    const events = await simulate(scripts, 4, () => 0);
    expect(
      events.filter((event) => event.kind === "start").map((event) => [event.item, event.running]),
    ).toEqual([
      ["a", 1],
      ["b", 2],
      ["c", 3],
      ["d", 4],
      ["e", 4],
      ["f", 4],
    ]);
  });

  it("drops to one at a time after a refusal for rate limits, waits its Retry-After, then tries that model once more", async () => {
    const scripts: Record<string, Script> = {
      a: { outcomes: ["pass"] },
      b: { outcomes: ["rate-limit", "pass"], afterMs: 3_000 },
      c: { outcomes: ["pass"] },
      d: { outcomes: ["pass"] },
      e: { outcomes: ["pass"] },
      f: { outcomes: ["pass"] },
    };
    // b's refusal comes back first; a, c and d are still in flight.
    const events = await simulate(scripts, 4, (count) => (count === 4 ? 1 : 0));
    const order = events
      .filter((event) => event.kind !== "end")
      .map((event) =>
        event.kind === "start"
          ? `start ${event.item} (${event.running})`
          : event.kind === "wait"
            ? `wait ${event.ms}`
            : `finished ${event.item} ${event.result}`,
      );
    expect(order).toEqual([
      "start a (1)",
      "start b (2)",
      "start c (3)",
      "start d (4)",
      "finished a pass",
      "finished c pass",
      "finished d pass",
      "wait 3000",
      "start b (1)",
      "finished b pass",
      "start e (1)",
      "finished e pass",
      "start f (1)",
      "finished f pass",
    ]);
  });

  it("waits at most 60 seconds, and 60 seconds when the refusal names no wait", async () => {
    expect(CUSTOM_RATE_LIMIT_WAIT_MAX_MS).toBe(60_000);
    const waits = async (afterMs?: number) =>
      (await simulate({ a: { outcomes: ["rate-limit", "pass"], afterMs } }, 4, () => 0)).flatMap(
        (event) => (event.kind === "wait" ? [event.ms] : []),
      );
    expect(await waits(600_000)).toEqual([60_000]);
    expect(await waits(undefined)).toEqual([60_000]);
    expect(await waits(0)).toEqual([0]);
  });

  it("reports a second refusal for rate limits as the model's result", async () => {
    const events = await simulate(
      { a: { outcomes: ["rate-limit", "rate-limit"], afterMs: 1_000 } },
      4,
      () => 0,
    );
    expect(events.filter((event) => event.kind === "finished")).toEqual([
      { kind: "finished", item: "a", result: "rate-limit", at: 1_000 },
    ]);
  });

  it("tries a model that timed out beside others once more alone, after the rest", async () => {
    const scripts: Record<string, Script> = {
      a: { outcomes: ["timeout", "pass"] },
      b: { outcomes: ["pass"] },
      c: { outcomes: ["pass"] },
    };
    const events = await simulate(scripts, 4, () => 0);
    expect(
      events
        .filter((event) => event.kind === "start" || event.kind === "finished")
        .map((event) =>
          event.kind === "start"
            ? `start ${event.item} (${event.running})`
            : `finished ${event.item}`,
        ),
    ).toEqual([
      "start a (1)",
      "start b (2)",
      "start c (3)",
      "finished b",
      "finished c",
      "start a (1)",
      "finished a",
    ]);
  });

  it("reports a time-out at once when the check ran alone", async () => {
    const events = await simulate({ a: { outcomes: ["timeout", "pass"] } }, 1, () => 0);
    expect(events.filter((event) => event.kind === "start")).toHaveLength(1);
    expect(events.filter((event) => event.kind === "finished")).toEqual([
      { kind: "finished", item: "a", result: "timeout", at: 0 },
    ]);
  });

  it("starts nothing after a stopping result, and still reports the checks in flight", async () => {
    const scripts: Record<string, Script> = {
      a: { outcomes: ["stop"] },
      b: { outcomes: ["fail"] },
      c: { outcomes: ["pass"] },
      d: { outcomes: ["pass"] },
      e: { outcomes: ["pass"] },
    };
    const events = await simulate(scripts, 2, () => 0);
    expect(events.filter((event) => event.kind === "finished").map((event) => event.item)).toEqual([
      "a",
      "b",
    ]);
  });

  it("rejects with a check's thrown error once the checks in flight end", async () => {
    let release: () => void = () => {};
    const finished: string[] = [];
    const run = runCustomChecks(["a", "b", "c"], {
      atOnce: 2,
      check: (item) =>
        item === "a"
          ? Promise.reject(new Error("The draft was cancelled."))
          : new Promise<CustomCheckAttempt<string>>((resolve) => {
              release = () => resolve({ result: item });
            }),
      finished: (item) => finished.push(item),
    });
    await flush();
    release();
    await expect(run).rejects.toThrow("The draft was cancelled.");
    expect(finished).toEqual(["b"]);
  });

  // Recheck's `finished` saves a proof, and a full disk or a permission error
  // there must end the run rather than leave it running.
  it("rejects with the error a result's own handling threw, and starts nothing more", async () => {
    const started: string[] = [];
    const run = runCustomChecks(["a", "b"], {
      atOnce: 1,
      check: async (item) => {
        started.push(item);
        return { result: item };
      },
      finished: () => {
        throw new Error("ENOSPC: no space left on device");
      },
    });
    await expect(run).rejects.toThrow("ENOSPC: no space left on device");
    expect(started).toEqual(["a"]);
  });

  it("ends a rate-limit wait at once when the run is stopped", async () => {
    const abort = new AbortController();
    const started: string[] = [];
    const run = runCustomChecks(["a", "b"], {
      atOnce: 1,
      signal: abort.signal,
      check: async (item) => {
        started.push(item);
        return { result: item, retry: { reason: "rate-limit", afterMs: 60_000 } };
      },
      finished: () => {},
    });
    await flush();
    abort.abort();
    await run;
    expect(started).toEqual(["a"]);
  });

  it("keeps every rule across generated runs (2000 runs, seed 8364)", async () => {
    const random = seededRandom(8364);
    const outcome = (): Outcome =>
      pickFrom(random, ["pass", "pass", "pass", "fail", "stop", "rate-limit", "timeout"] as const);
    for (let run = 0; run < 2000; run++) {
      const count = Math.floor(random() * 13);
      const atOnce = pickFrom(random, [1, 2, 4, 4]);
      const scripts: Record<string, Script> = {};
      for (let index = 0; index < count; index++)
        scripts[`model-${index}`] = {
          outcomes: [outcome(), outcome()],
          afterMs: pickFrom(random, [undefined, 0, 1_000, 3_000, 59_000, 120_000]),
        };
      const events = await simulate(scripts, atOnce, (pending) => Math.floor(random() * pending));
      checkRules(events, scripts, atOnce);
    }
  });
});
