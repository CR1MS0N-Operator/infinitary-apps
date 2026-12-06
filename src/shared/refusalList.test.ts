import { describe, expect, it } from "vitest";
import { formatRefusalList, REFUSAL_LIST_CAP } from "./refusalList";

// INF-9094 part 4: a long refusal list prints its count, its first names and the read that lists the rest.
describe("formatRefusalList", () => {
  it("prints every item when within the cap", () => {
    expect(formatRefusalList(["a", "b", "c"], "read the rest")).toBe("a, b, c");
  });

  it("prints total count, first names and the read for the rest past the cap", () => {
    const items = Array.from({ length: REFUSAL_LIST_CAP + 3 }, (_, i) => `item-${i + 1}`);
    const text = formatRefusalList(items, "call tasks for the rest");
    expect(text).toContain("13 total, first 10:");
    expect(text).toContain("item-1, item-2");
    expect(text).toContain("item-10");
    expect(text).not.toContain("item-11");
    expect(text).toContain("3 more; call tasks for the rest");
  });
});
