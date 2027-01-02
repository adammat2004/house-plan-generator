import { describe, expect, it } from "vitest";
import { easeIn, FULL, SHOWN_FROM } from "@/editor/rendering/three/exposure";
import { middleStops } from "@/editor/rendering/three/meter";

/** A spot `stops` from middling, as the meter's shader writes it. */
const spot = (stops: number) => {
  const v = (stops / 20 + 0.5) * 255;
  return [Math.floor(v), Math.round((v % 1) * 255), 0, 255];
};

describe("a room's light settling", () => {
  it("takes over gently, and wholly before it's finished", () => {
    const shares = Array.from({ length: FULL - SHOWN_FROM + 1 }, (_, i) => easeIn(SHOWN_FROM + i));
    expect(shares[0]).toBeGreaterThan(0);
    expect(shares[0]).toBeLessThan(0.01);
    expect(shares.at(-1)).toBe(1);
    shares.slice(1).forEach((s, i) => {
      expect(s).toBeGreaterThanOrEqual(shares[i]);
      expect(s - shares[i]).toBeLessThan(0.03);
    });
  });

  it("is measured by the middle of what's in view, whatever a window or a dark corner does", () => {
    const wall = Array.from({ length: 60 }, () => spot(-1.5)).flat();
    const window = Array.from({ length: 20 }, () => spot(4)).flat();
    const dark = Array.from({ length: 20 }, () => spot(-9)).flat();
    expect(middleStops(new Uint8Array([...window, ...wall, ...dark]))).toBeCloseTo(-1.5, 2);
  });
});
