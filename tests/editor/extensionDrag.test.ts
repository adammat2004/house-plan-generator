import { describe, expect, it } from "vitest";
import { applyCommand } from "@/domain/commands";
import { extensionById, extensionParts, extensionReach } from "@/domain/exterior/extensions";
import type { PlanDocument } from "@/domain/plan/types";
import { extensionFrame, extensionPoint, GRIPS, movedTo, resized } from "@/editor/rendering/three/extensionDrag";
import { apply, envelope, newHouse } from "../helpers";

const walls = envelope(newHouse(12, 9)).sides;
const at = (side: keyof typeof walls, offset = 3): PlanDocument => apply(newHouse(12, 9), { type: "addExtension", extension: { id: "x", wallId: walls[side], offset, width: 5, depth: 3 } });
const of = (doc: PlanDocument) => extensionById(doc.levels[0], "x")!;
const NONE = { along: 0, out: 0, up: 0 };

describe("pulling an extension's handles", () => {
  it.each(["north", "south", "east", "west"] as const)("keeps the opposite side still on the %s wall", (side) => {
    const doc = at(side, 2);
    const x = of(doc);
    // Seen from outside, "right" is the way along the front.
    const { along, out } = extensionFrame(x);
    expect(extensionPoint(x, 1, 1).x - extensionPoint(x, 0, 1).x).toBeCloseTo(along.x * 5);
    for (const [grip, travel, fixed] of [
      ["left", { ...NONE, along: -0.52 }, [1, 0]],
      ["bottomRight", { along: 0.5, out: 0.48, up: 0 }, [0, 0]],
      ["topLeft", { along: 0.7, out: 0, up: 0.6 }, [1, 0]],
    ] as const) {
      const next = of(apply(doc, { type: "updateExtension", extensionId: "x", changes: resized(doc.levels[0], x, grip, travel) }));
      const [s, d] = fixed;
      expect(extensionPoint(next, s, d).x).toBeCloseTo(extensionPoint(x, s, d).x);
      expect(extensionPoint(next, s, d).y).toBeCloseTo(extensionPoint(x, s, d).y);
      if (grip === "bottomRight") expect(next.depth).toBeCloseTo(3.5);
      if (grip === "topLeft") expect(next.height).toBeCloseTo(3);
    }
    expect(Math.abs(out.x) + Math.abs(out.y)).toBe(1);
  });

  it("never asks for a size the model refuses", () => {
    const doc = at("north");
    for (const grip of GRIPS) {
      for (const far of [-40, 40]) {
        const result = applyCommand(doc, { type: "updateExtension", extensionId: "x", changes: resized(doc.levels[0], of(doc), grip, { along: far, out: far, up: far }) });
        expect(result.ok, `${grip} ${far}`).toBe(true);
      }
    }
  });
});

describe("moving an extension", () => {
  it("slides along its wall, snapping to the middle, and goes round to another wall", () => {
    const doc = at("north");
    const x = of(doc);
    const { back } = extensionFrame(x);
    const { min, max } = extensionReach(doc.levels[0], x);
    expect(movedTo(doc.levels[0], x, back)).toEqual({ wallId: x.hostWallId, offset: 3 });
    expect(movedTo(doc.levels[0], x, { x: 6.1, y: 9 })!.offset).toBeCloseTo((min + max - 5) / 2);
    expect(movedTo(doc.levels[0], x, { x: 40, y: 45 })!.offset).toBeGreaterThanOrEqual(min);
    const round = movedTo(doc.levels[0], x, { x: 14, y: 4.6 })!;
    expect(round.wallId).toBe(walls.east);
    expect(extensionParts(apply(doc, { type: "updateExtension", extensionId: "x", changes: round }).levels[0])[0].facing).toBe("east");
  });
});
