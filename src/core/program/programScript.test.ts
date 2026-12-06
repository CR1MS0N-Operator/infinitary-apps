import type { Slot } from "@shared/modelSlots";
import { describe, expect, it } from "vitest";
import { callDigest, namedPremiumUnasked, programRefusal } from "./programScript";

// INF-799 piece 2, the captain's Approve and build on "Plan task-graph
// programs, typed results first": a program is filed only when the host can
// run it, and a refused one files nothing; the journal keys each call by
// its digest so a replay takes the recorded answer.

/** A review program as the first mate writes one: find, then cap each file. */
const REVIEW = `
const found = await task("Find where a typed result is rendered.", { label: "find", schema: { type: "object" } });
return Promise.all(found.files.map((file) => task("Cap " + file, { after: ["find"] })));
`;

describe("what the host checks of a program before filing it", () => {
  it("files a script that compiles as an async body, with its bound", () => {
    expect(programRefusal({ script: REVIEW, bound: 6 })).toBeUndefined();
    expect(programRefusal({ script: REVIEW, bound: 6, args: { module: "meter" } })).toBeUndefined();
  });

  it("refuses a missing script, a bound that is not a whole number of at least 1, and a script that does not compile", () => {
    expect(programRefusal({ bound: 2 })).toContain("program.script must be");
    expect(programRefusal({ script: "  ", bound: 2 })).toContain("program.script must be");
    expect(programRefusal({ script: REVIEW })).toContain("program.bound must be");
    expect(programRefusal({ script: REVIEW, bound: 0 })).toContain("program.bound must be");
    expect(programRefusal({ script: REVIEW, bound: 2.5 })).toContain("program.bound must be");
    expect(programRefusal({ script: "return task(", bound: 2 })).toContain(
      "program.script does not compile",
    );
  });

  it("refuses a script that imports code, statically or at runtime", () => {
    expect(programRefusal({ script: 'import fs from "node:fs";', bound: 1 })).toContain(
      "does not compile",
    );
    expect(programRefusal({ script: 'const fs = await import("node:fs");', bound: 1 })).toContain(
      "imports code",
    );
  });

  it("refuses args that are not JSON", () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(programRefusal({ script: REVIEW, bound: 1, args: circular })).toBe(
      "program.args must be JSON.",
    );
  });
});

describe("the digest that keys a call in the journal", () => {
  it("is equal for equal calls whatever the key order, and differs when any argument does", () => {
    const a = callDigest("task", ["Cap meter.ts", { label: "cap", after: ["find"] }]);
    expect(callDigest("task", ["Cap meter.ts", { after: ["find"], label: "cap" }])).toBe(a);
    // An option left undefined is the same call as one never given.
    expect(
      callDigest("task", ["Cap meter.ts", { label: "cap", after: ["find"], schema: undefined }]),
    ).toBe(a);
    expect(callDigest("task", ["Cap gauge.ts", { label: "cap", after: ["find"] }])).not.toBe(a);
    expect(callDigest("ask", ["Cap meter.ts", { label: "cap", after: ["find"] }])).not.toBe(a);
  });
});

// INF-8592 finding 3 part 3: a program takes the model the captain named for its task. Rule: a
// part whose script names a model placed at premium waits unless its program carries the
// captain's premium ask or the offering it opens on is one the captain's named model reaches.
// Outside issue #227: each name reaches what R0 resolves it to - a whole provider/model key the
// record knows, otherwise every offering whose own id is the name, which may itself hold a
// slash. The name alone refuses only when every offering it reaches is premium without consent;
// otherwise the offering a session opens on decides.
describe("the premium check on a part's named model", () => {
  const PROVIDERS = ["anthropic", "openrouter", "github-copilot"];
  // `anthropic/claude-fable-5-2` is OpenRouter's own id for a model another provider keys the same.
  const IDS = [
    "claude-fable-5-2",
    "claude-opus-5-5",
    "gpt-5.5",
    "meta/llama-5",
    "anthropic/claude-fable-5-2",
  ];
  const KNOWN = PROVIDERS.flatMap((provider) => IDS.map((id) => `${provider}/${id}`));
  type Name = { provider: string; id: string; keyed: boolean };
  const written = (name: Name) => (name.keyed ? `${name.provider}/${name.id}` : name.id);
  /** The offerings one written name reaches: the known key itself, else every key of that own id. */
  const reach = (text: string) =>
    KNOWN.includes(text) ? [text] : KNOWN.filter((key) => key.slice(key.indexOf("/") + 1) === text);
  const stub = (premium: ReadonlySet<string>) => ({
    namedOfferings: reach,
    slotsOf: (ref: { provider: string; id: string }) =>
      premium.has(`${ref.provider}/${ref.id}`) ? (["premium"] as Slot[]) : [],
  });
  const ref = (key: string) => ({
    provider: key.slice(0, key.indexOf("/")),
    id: key.slice(key.indexOf("/") + 1),
  });
  const research = { shape: { kind: "research" as const } };

  it("refuses a part naming another provider's model whose own id is the captain's whole key", () => {
    const model = "openrouter/anthropic/claude-fable-5-2";
    const router = stub(new Set([model, "anthropic/claude-fable-5-2"]));
    const part = { model, override_model_id: model };
    expect(namedPremiumUnasked(router, part, research, "anthropic/claude-fable-5-2")).toBe(model);
    expect(
      namedPremiumUnasked(router, part, research, "anthropic/claude-fable-5-2", ref(model)),
    ).toBe(model);
  });

  it("refuses at the open a premium offering the captain's pick does not reach, though the name also reaches one it does", () => {
    const model = "claude-fable-5-2";
    const router = stub(new Set(["anthropic/claude-fable-5-2", "openrouter/claude-fable-5-2"]));
    const part = { model, override_model_id: model };
    const captain = "anthropic/claude-fable-5-2";
    expect(namedPremiumUnasked(router, part, research, captain, ref(captain))).toBeUndefined();
    expect(
      namedPremiumUnasked(router, part, research, captain, ref("openrouter/claude-fable-5-2")),
    ).toBe(model);
  });

  it("refuses at the open the premium model a name falls to while the whole key it names is off", () => {
    // `anthropic/claude-fable-5-2` is known but Off, so it sits in no slot; the session would
    // open on OpenRouter's premium model whose own id is that key.
    const model = "anthropic/claude-fable-5-2";
    const collision = "openrouter/anthropic/claude-fable-5-2";
    const router = stub(new Set([collision]));
    const part = { model, override_model_id: model };
    expect(namedPremiumUnasked(router, part, research)).toBeUndefined();
    expect(namedPremiumUnasked(router, part, research, undefined, ref(collision))).toBe(model);
  });

  it("holds for 20,000 seeded cases of names, slots, asks, the captain's model and the opened offering", () => {
    // mulberry32: a linear congruential step's low bits repeat, which left whole cases unreached.
    let seed = 8592;
    const next = (n: number) => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) % n;
    };
    const pick = <T>(items: readonly T[]) => items[next(items.length)] as T;
    const name = (): Name => ({
      provider: pick(PROVIDERS),
      id: pick(IDS),
      keyed: next(2) === 0,
    });
    /**
     * A captain's model whose reach covers `key`: the key itself, or that offering's own id
     * unless the id is itself a known key (`anthropic/claude-fable-5-2`), which names that key.
     */
    const captainFor = (key: string) => {
      const { id } = ref(key);
      return next(2) === 0 || KNOWN.includes(id) ? key : id;
    };
    // Each case is built for one outcome the rule names, so the expected answer is the
    // fixture's own, never the guard's branches.
    const CASES = ["asked", "not-premium", "captain-reaches", "unauthorized"] as const;
    for (let n = 0; n < 20_000; n += 1) {
      const model = written(name());
      const reached = reach(model);
      if (!reached.length) continue;
      const premium = new Set(KNOWN.filter(() => next(2) === 0));
      const kind = pick(CASES);
      const atOpen = next(2) === 0;
      // At the open the offering it opens on decides; by name, one reachable offering decides
      // for a pass, and every reachable offering must be refused for a refusal.
      const deciding = atOpen
        ? [pick(reached)]
        : kind === "unauthorized"
          ? reached
          : [pick(reached)];
      let captain: string | undefined;
      if (kind === "not-premium") for (const key of deciding) premium.delete(key);
      else for (const key of deciding) premium.add(key);
      if (kind === "captain-reaches") captain = captainFor(deciding[0] as string);
      if (kind === "unauthorized") {
        captain = undefined;
        if (next(2) === 0) {
          const candidate = written(name());
          if (!reach(candidate).some((key) => deciding.includes(key))) captain = candidate;
        }
      }
      const expected = kind === "unauthorized" ? model : undefined;
      expect(
        namedPremiumUnasked(
          stub(premium),
          { model, override_model_id: model },
          { shape: { kind: "research", ...(kind === "asked" ? { premium_ask: true } : {}) } },
          captain,
          atOpen ? ref(deciding[0] as string) : undefined,
        ),
        JSON.stringify({ model, kind, atOpen, captain, deciding, premium: [...premium] }),
      ).toBe(expected);
    }
  });
});
