import { describe, expect, it } from "vitest";
import {
  captureWords,
  type ElementCapture,
  elementCaptureBlock,
  elementCaptureSchema,
} from "./elementPicking";

function capture(overrides: Partial<ElementCapture> = {}): ElementCapture {
  return {
    id: "abc123",
    resolution: "chromium",
    application: "Infinitary",
    windowTitle: "Infinitary",
    tree: [
      { role: "button", name: "Send it", selector: "div > button:nth-of-type(2)" },
      { role: "form", name: "" },
      { role: "document", name: "Infinitary" },
    ],
    box: { x: 100, y: 200, width: 80, height: 32 },
    picture: { width: 800, height: 600 },
    at: 1,
    ...overrides,
  };
}

describe("elementCaptureSchema", () => {
  it("round-trips a full capture", () => {
    const parsed = elementCaptureSchema.safeParse(capture());
    expect(parsed.success).toBe(true);
  });

  it("takes a region capture with no tree", () => {
    const parsed = elementCaptureSchema.safeParse(
      capture({ resolution: "region", tree: undefined, fallback: "no-tree" }),
    );
    expect(parsed.success).toBe(true);
  });
});

describe("captureWords", () => {
  it("names the element by role and name with its application", () => {
    expect(captureWords(capture())).toBe('button "Send it" · Infinitary');
  });

  it("names an unnamed node by its role alone", () => {
    expect(captureWords(capture({ tree: [{ role: "slider" }] }))).toBe("slider · Infinitary");
  });

  it("says what a region capture is", () => {
    const words = captureWords(
      capture({ resolution: "region", tree: undefined, application: undefined }),
    );
    expect(words.length).toBeGreaterThan(0);
  });
});

describe("elementCaptureBlock", () => {
  it("carries the structured identity the agent acts on", () => {
    const block = elementCaptureBlock(capture(), 1);
    expect(block).toContain("- application: Infinitary");
    expect(block).toContain('- element: button "Send it"');
    expect(block).toContain("- css selector: div > button:nth-of-type(2)");
    expect(block).toContain("- screen box: 100,200 80×32 in screen points");
    expect(block).toContain("- ancestry:");
    expect(block).toContain("the surface's own accessibility tree");
  });

  it("never computes the expected from the input: the exact block is typed", () => {
    const block = elementCaptureBlock(capture(), 2);
    expect(block.startsWith("Pointed at element 2 (attachment 2 is the element's region")).toBe(
      true,
    );
  });

  it("a region capture says why no tree named it", () => {
    const block = elementCaptureBlock(
      capture({ resolution: "region", tree: undefined, fallback: "tree-empty" }),
      1,
    );
    expect(block).toContain("unnamed region");
    expect(block).toContain("the accessibility tree names nothing here");
    expect(block).toContain("go by the screenshot and the box");
  });

  it("orders the ancestry outermost first", () => {
    const block = elementCaptureBlock(capture(), 1);
    const ancestry = block.split("\n").find((line) => line.startsWith("- ancestry:")) ?? "";
    expect(ancestry.indexOf("document")).toBeLessThan(ancestry.indexOf("form"));
  });

  it("omits the fields the tree did not give", () => {
    const block = elementCaptureBlock(
      capture({ application: undefined, windowTitle: undefined, pageUrl: undefined }),
      1,
    );
    expect(block).not.toContain("- application:");
    expect(block).not.toContain("- window:");
    expect(block).not.toContain("- page:");
  });
});
