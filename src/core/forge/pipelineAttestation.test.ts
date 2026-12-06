import { describe, expect, it } from "vitest";
import {
  NO_MISTAKES_ATTESTATION_PREFIX,
  NO_MISTAKES_SIGNATURE,
  pipelineAttestationSection,
} from "./pipelineAttestation";

// INF-9545, the captain: "we should remove this visible text from PRs raised by
// infinitary. just the hidden attestation ... is sufficient already".
describe("the review record a pull request carries", () => {
  it("shows nothing on the page, yet keeps the signature and attestation the checks read", () => {
    const section = pipelineAttestationSection("bed13ef93a8a685b38c9fff6000ecd4a2806f07f", {
      label: "Passed live",
      reason: "Every scenario passed live.",
      revision: 2,
      verdict: "go",
      live: 2,
      total: 2,
      rows: [],
    });
    const lines = section.split("\n").filter((line) => line.trim() !== "");
    for (const line of lines) expect(line).toMatch(/^<!-- .* -->$/);
    expect(lines).toEqual([
      `<!-- ${NO_MISTAKES_SIGNATURE} -->`,
      expect.stringMatching(`^${NO_MISTAKES_ATTESTATION_PREFIX}`),
    ]);
  });
});
