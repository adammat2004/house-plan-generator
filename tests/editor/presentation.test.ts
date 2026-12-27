import { describe, expect, it } from "vitest";
import { presentationLayout, scaleBarLength } from "@/editor/rendering/presentation";

describe("the presentation image's scale bar", () => {
  it("picks a round length near the size asked for", () => {
    // 50 px a metre: 200 px is 4 m, nearest 5.
    expect(scaleBarLength(1 / 50, 200)).toBe(5);
    // 10 px a metre: 200 px is 20 m.
    expect(scaleBarLength(1 / 10, 200)).toBe(20);
    // Very close in, a metre; very far out, a hundred.
    expect(scaleBarLength(1 / 1000, 200)).toBe(1);
    expect(scaleBarLength(1, 200)).toBe(100);
  });
});

describe("the presentation image's layout", () => {
  it("puts the house beside a tall plan and above a wide one, never over it", () => {
    const tall = presentationLayout({ width: 1800, height: 2400 });
    expect(tall.plan).toEqual({ x: tall.house.width, y: 0 });
    expect(tall).toMatchObject({ width: tall.house.width + 1800, height: 2400 });
    const wide = presentationLayout({ width: 2400, height: 1200 });
    expect(wide.plan).toEqual({ x: 0, y: wide.house.height });
    expect(wide).toMatchObject({ width: 2400, height: wide.house.height + 1200 });
  });
});
