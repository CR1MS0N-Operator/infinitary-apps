import { describe, expect, it } from "vitest";
import { formalVerificationSchema } from "./formalVerification";

/**
 * INF-8227's approved plan: a story's formal verification part gives one to
 * six rules, each with the numbers its method needs and no others, or one
 * no-rule reason, so the strength words the app writes always have their
 * numbers and a sampled check can never carry a proof's shape.
 */
const RULE = {
  rule: "The parts of a split bill always sum to the total, to the cent.",
  breakCheck: "Rounding each part down failed on a bill of 10.01 split three ways.",
  unchecked: "Bills in currencies with three decimal places.",
};
const refused = (part: unknown) => formalVerificationSchema.safeParse(part).success === false;

describe("a story's formal verification part", () => {
  it("takes rules with their method's numbers, or one no-rule reason", () => {
    expect(
      refused({
        rules: [
          { ...RULE, method: "property", cases: 2000, seed: "20261201" },
          { ...RULE, method: "bounded", bound: "bills split up to 6 ways" },
          { ...RULE, method: "proof" },
        ],
      }),
    ).toBe(false);
    expect(refused({ noRule: "It renames a label." })).toBe(false);
  });

  it("refuses both or neither, too many rules, and numbers that do not fit the method", () => {
    expect(refused({})).toBe(true);
    expect(refused({ rules: [{ ...RULE, method: "proof" }], noRule: "It renames a label." })).toBe(
      true,
    );
    expect(
      refused({ rules: Array.from({ length: 7 }, () => ({ ...RULE, method: "proof" })) }),
    ).toBe(true);
    expect(refused({ rules: [{ ...RULE, method: "property", cases: 2000 }] })).toBe(true);
    expect(refused({ rules: [{ ...RULE, method: "proof", cases: 2000, seed: "1" }] })).toBe(true);
    expect(refused({ rules: [{ ...RULE, method: "bounded" }] })).toBe(true);
    expect(
      refused({ rules: [{ ...RULE, method: "property", cases: 9, seed: "1", bound: "3" }] }),
    ).toBe(true);
  });
});
