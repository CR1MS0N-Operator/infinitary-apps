import { describe, expect, it } from "vitest";
import { z } from "zod";
import { formatZodPath, parseWithZodRefusal, zodRefusal } from "./zodRefusal";

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * INF-9094 part p2-schema-translator: one translator words every schema
 * refusal an agent meets, naming parameter paths, what came, and what passes,
 * reporting every fault, folding repeated sibling faults, and never printing JSON.
 */
describe("zodRefusal", () => {
  it("formats nested object and array paths in tool parameter names", () => {
    expect(formatZodPath(["parts", 0, "goal"])).toBe("parts[0].goal");
    expect(formatZodPath(["observations", 0, "evidence", 2])).toBe("observations[0].evidence[2]");
    expect(formatZodPath([])).toBe("the input");
    expect(formatZodPath([], "story")).toBe("story");
  });

  it("reports string length, array count, and numeric bounds with what came and what passes", () => {
    const schema = z.object({
      parts: z.array(
        z.object({
          goal: z.string().min(1).max(2000),
        }),
      ),
      tags: z.array(z.string()).min(1).max(2),
      retries: z.number().int().min(1).max(5),
    });
    const input = {
      parts: [{ goal: "x".repeat(2412) }],
      tags: ["a", "b", "c"],
      retries: 9,
    };
    const parsed = schema.safeParse(input);
    if (parsed.success) throw new Error("expected parse failure");
    const text = zodRefusal(parsed.error, { input });
    expect(text).toContain("parts[0].goal is 2,412 characters, and at most 2,000 characters pass.");
    expect(text).toContain("tags has 3 items, and at most 2 items pass.");
    expect(text).toContain("retries is 9, and at most 5 pass.");
    expect(text).not.toContain('{"code"');
  });

  it("reports missing required fields and wrong types cleanly", () => {
    const schema = z.object({
      id: z.string(),
      seed: z.string(),
      cases: z.number().int(),
    });
    const input = { seed: 42, cases: 1.5 };
    const parsed = schema.safeParse(input);
    if (parsed.success) throw new Error("expected parse failure");
    const text = zodRefusal(parsed.error, { input });
    expect(text).toContain("id is required (text).");
    expect(text).toContain("seed is a number (42), and text passes.");
    expect(text).toContain("cases is 1.5, and a whole number passes.");
  });

  it("does not report a missing nested key as required when input does not hold its parent", () => {
    const inner = z.object({ nested: z.object({ observations: z.array(z.string()) }) });
    const parsed = inner.safeParse({ nested: { observations: "x" } });
    if (parsed.success) throw new Error("expected parse failure");
    // Passing an unrelated root object must not turn `observations` into `is required`.
    const text = zodRefusal(parsed.error, { input: { other: 1 } });
    expect(text).toBe("nested.observations must be a list.");
    expect(text).not.toContain("is required");
  });

  it("lists enum values and truncates long enum lists with count and first names", () => {
    const small = z.object({ kind: z.enum(["plan", "run", "review"]) });
    const r1 = small.safeParse({ kind: "bogus" });
    if (r1.success) throw new Error("expected parse failure");
    expect(zodRefusal(r1.error, { input: { kind: "bogus" } })).toBe(
      'kind is "bogus"; use one of: "plan", "run", "review".',
    );

    const manyValues = Array.from({ length: 15 }, (_, i) => `v${i + 1}`) as [string, ...string[]];
    const large = z.object({ mode: z.enum(manyValues) });
    const r2 = large.safeParse({ mode: "other" });
    if (r2.success) throw new Error("expected parse failure");
    const text2 = zodRefusal(r2.error, { input: { mode: "other" } });
    expect(text2).toContain('mode is "other"; use one of 15 values, starting with "v1"');
    expect(text2).toContain('"v8"');
    expect(text2).not.toContain('"v9"');
  });

  it("describes regex patterns in words with an example", () => {
    const schema = z.object({
      id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
      head: z.string().regex(/^[0-9a-f]{40}$/),
    });
    const input = { id: "Bad_ID", head: "abc123" };
    const parsed = schema.safeParse(input);
    if (parsed.success) throw new Error("expected parse failure");
    const text = zodRefusal(parsed.error, { input });
    expect(text).toContain(
      'id is "Bad_ID", and it must be lowercase letters, digits and hyphens, such as "save-row".',
    );
    expect(text).toContain(
      'head is "abc123", and it must be a full 40-character lowercase hex commit id',
    );
  });

  it("folds repeated faults on sibling array items into one sentence", () => {
    const schema = z.object({
      parts: z.array(
        z.object({
          goal: z.string().max(10),
        }),
      ),
    });
    const input3 = {
      parts: [{ goal: "12345678901" }, { goal: "123456789012" }, { goal: "1234567890123" }],
    };
    const r3 = schema.safeParse(input3);
    if (r3.success) throw new Error("expected parse failure");
    const t3 = zodRefusal(r3.error, { input: input3 });
    expect(t3).toBe(
      "parts[0].goal (11 chars), parts[1].goal (12 chars) and parts[2].goal (13 chars) exceed the limit; at most 10 characters pass.",
    );

    const input5 = {
      parts: Array.from({ length: 5 }, (_, i) => ({ goal: "x".repeat(12 + i) })),
    };
    const r5 = schema.safeParse(input5);
    if (r5.success) throw new Error("expected parse failure");
    const t5 = zodRefusal(r5.error, { input: input5 });
    expect(t5).toBe(
      "5 items at parts[*].goal (parts[0].goal, parts[1].goal and 3 more) exceed the limit; at most 10 characters pass.",
    );
  });

  it("translates z.union and z.discriminatedUnion including unknown or missing discriminators", () => {
    const unionSchema = z.union([
      z.object({ method: z.literal("property"), cases: z.number().int().min(1), seed: z.string() }),
      z.object({ method: z.literal("bounded"), bound: z.string().min(1) }),
    ]);
    const input = { method: "property", cases: 0, seed: 123 };
    const r = unionSchema.safeParse(input);
    if (r.success) throw new Error("expected parse failure");
    const text = zodRefusal(r.error, { input });
    expect(text).toContain("cases is 0, and at least 1 pass.");
    expect(text).toContain("seed is a number (123), and text passes.");

    const discSchema = z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("plan"), reason: z.string().min(1) }),
      z.object({ kind: z.literal("run"), id: z.string().min(1) }),
    ]);
    const rUnknown = discSchema.safeParse({ kind: "bogus" });
    if (rUnknown.success) throw new Error("expected parse failure");
    expect(zodRefusal(rUnknown.error, { input: { kind: "bogus" }, prefix: "validation" })).toBe(
      'validation.kind is "bogus"; use one of: "plan", "run".',
    );

    const rMissing = discSchema.safeParse({});
    if (rMissing.success) throw new Error("expected parse failure");
    expect(zodRefusal(rMissing.error, { input: {}, prefix: "validation" })).toBe(
      'validation.kind is required; use one of: "plan", "run".',
    );
  });

  it("reports unrecognized keys, respects parameter prefixes, and renames fields", () => {
    const schema = z.strictObject({ requestId: z.string().min(1) });
    const input = { requestId: "", extra: 1 };
    const r = schema.safeParse(input);
    if (r.success) throw new Error("expected parse failure");
    expect(
      zodRefusal(r.error, {
        input,
        prefix: "response",
        rename: { requestId: "request_id" },
      }),
    ).toBe(
      "response.request_id is empty, and it needs non-empty text. response has unrecognized field extra; remove it.",
    );
  });

  it("preserves explicit domain messages attached to zod checks such as z.never", () => {
    const schema = z.object({
      net: z.never({ message: '"net" is retired: use "integrations" instead.' }).optional(),
    });
    const r = schema.safeParse({ net: { allow: ["example.com"] } });
    if (r.success) throw new Error("expected parse failure");
    expect(zodRefusal(r.error, { input: { net: { allow: ["example.com"] } } })).toBe(
      '"net" is retired: use "integrations" instead.',
    );
  });

  it("throws a translated Error from parseWithZodRefusal", () => {
    const schema = z.object({ name: z.string().min(1) });
    expect(() => parseWithZodRefusal(schema, { name: "" }, { lead: "Refused" })).toThrow(
      "Refused: name is empty, and it needs non-empty text.",
    );
  });

  it("never prints raw JSON and accounts for every fault at a sentence boundary across 500 seeded cases", () => {
    // Formal verification property test: deterministic PRNG over varied schemas
    // (including a real z.discriminatedUnion) and invalid inputs. Expected path
    // strings are computed independently here, never through formatZodPath.
    let state = 0x5a0d_9094;
    const next = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 0x100000000;
    };
    const pick = <T>(list: readonly T[]): T => {
      const value = list[Math.floor(next() * list.length)];
      if (value === undefined && !list.includes(undefined as T)) throw new Error("empty list");
      return value as T;
    };
    const int = (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1));

    const enumChoices = ["alpha", "beta", "gamma", "delta"] as const;
    const detailSchema = z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("note"), summary: z.string().min(1).max(16) }),
      z.object({ kind: z.literal("score"), value: z.number().int().min(1).max(10) }),
    ]);
    const schema = z.strictObject({
      id: z
        .string()
        .min(1)
        .max(16)
        .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
      mode: z.enum(enumChoices),
      count: z.number().int().min(1).max(100),
      detail: detailSchema,
      items: z
        .array(
          z.object({
            goal: z.string().min(1).max(20),
            tag: z.enum(["one", "two"]),
          }),
        )
        .min(1)
        .max(6),
    });

    const badIds = ["", "UPPER_CASE", "a".repeat(25), 123, null, undefined, '{"code":"x"}'];
    const badModes = ["other", 42, undefined, '[{"code":"y"}]'];
    const badCounts = [0, 150, 2.5, "ten", undefined];
    const badDetails = [
      { kind: "unknown" },
      {},
      { kind: "note", summary: "" },
      { kind: "score", value: 99 },
    ];
    const badGoals = ["", "g".repeat(28), 99, undefined];
    const badTags = ["three", 7, undefined];

    const expectedPathOf = (path: readonly PropertyKey[]): string =>
      path.reduce<string>(
        (acc, seg) =>
          typeof seg === "number" ? `${acc}[${seg}]` : acc ? `${acc}.${String(seg)}` : String(seg),
        "",
      );

    for (let i = 0; i < 500; i++) {
      const itemCount = int(0, 7);
      const items = Array.from({ length: itemCount }, () => ({
        goal: next() < 0.6 ? pick(badGoals) : "valid-goal",
        tag: next() < 0.5 ? pick(badTags) : "one",
      }));
      const input: Record<string, unknown> = {
        id: next() < 0.6 ? pick(badIds) : "good-id",
        mode: next() < 0.5 ? pick(badModes) : "alpha",
        count: next() < 0.5 ? pick(badCounts) : 10,
        detail: next() < 0.6 ? pick(badDetails) : { kind: "note", summary: "ok" },
        items,
      };
      if (next() < 0.3) input.bogus = "extra";

      const parsed = schema.safeParse(input);
      if (parsed.success) continue;

      const text = zodRefusal(parsed.error, { input });
      expect(text.length).toBeGreaterThan(0);
      expect(text).not.toContain('[{"code"');
      expect(text).not.toContain('"path":');
      expect(text).not.toContain('"message":');
      expect(text).not.toContain("Invalid discriminator value");

      // Match each fault by both its path at a sentence/list boundary AND a
      // code-specific phrase so two distinct faults on the same path (e.g.
      // id "" failing both minLength and regex) cannot share one sentence.
      const codePatternOf = (code: string): RegExp => {
        switch (code) {
          case "too_small":
            return /(?:is empty|is blank|are empty|at least|more than|below the limit)/;
          case "too_big":
            return /(?:at most|fewer than|less than|exceed the limit)/;
          case "invalid_format":
            return /(?:must be |do not match the expected format)/;
          case "invalid_type":
            return /(?:is required|are required|passes|wrong type)/;
          case "invalid_value":
          case "invalid_union":
            return /(?:use one of:|only )/;
          default:
            return /./;
        }
      };
      const sentences = text.split(/(?<=\.)\s+/);
      for (const issue of parsed.error.issues) {
        if (issue.code === "unrecognized_keys") {
          for (const key of (issue as { keys?: string[] }).keys ?? []) {
            expect(text).toMatch(
              new RegExp(`unrecognized fields? [^.]*\\b${escapeRegExp(key)}\\b`),
            );
          }
          continue;
        }
        const exact = expectedPathOf(issue.path);
        const wildcard = exact.replace(/\[\d+\]/g, "[*]");
        const atBoundary = new RegExp(`(?:^|, |and )${escapeRegExp(exact)}(?=[ .,(:])`);
        const foldedBoundary = new RegExp(`items at ${escapeRegExp(wildcard)} \\(`);
        const codePat = codePatternOf(issue.code);
        const matched = sentences.some(
          (sentence) =>
            (atBoundary.test(sentence) || (wildcard !== exact && foldedBoundary.test(sentence))) &&
            codePat.test(sentence),
        );
        expect(matched, `missing ${issue.code} for ${exact} in "${text}"`).toBe(true);
      }
    }
  });
});
