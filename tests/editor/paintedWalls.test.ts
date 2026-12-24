import { expect, it } from "vitest";
import { DEFAULT_BRIEF } from "@/domain/brief/schema";
import { planLayouts } from "@/domain/design/stripPlanner";
import { roomContext } from "@/domain/furniture/layout";
import { buildHouseModel } from "@/editor/rendering/three/houseModel";
import { level, newHouse } from "../helpers";

const OPTIONS = { cutaway: false, roof: false, dimensions: false, landscape: false, furniture: false };

it("leaves no unpainted wall end lying flush in a painted room's wall", () => {
  const { candidates } = planLayouts({ intent: { action: "generate_layouts", brief: { ...DEFAULT_BRIEF, bedrooms: 3 }, count: 3, footprint: "auto" }, source: newHouse(), brief: DEFAULT_BRIEF, idPrefix: "c" });
  let walls = 0;
  for (const { document } of candidates) {
    const lvl = structuredClone(level(document));
    for (const room of Object.values(lvl.rooms)) room.wallColour = "sage";
    const boxes = buildHouseModel(lvl, OPTIONS).boxes.filter((b) => b.kind === "wall");
    const flush: string[] = [];
    for (const room of Object.values(lvl.rooms))
      for (const edge of roomContext(lvl, room.id)?.edges ?? [])
        for (const b of boxes) {
          walls++;
          for (const [end, way] of [[0, -1], [1, 1]] as const) {
            const [nx, ny] = [Math.cos(b.angle) * way, Math.sin(b.angle) * way];
            // Facing into the room, in the plane of its wall, and drawn.
            if (b.buried?.[end] || nx * edge.normal.x + ny * edge.normal.y > -0.9) continue;
            const at = { x: b.center.x + (nx * b.length) / 2, y: b.center.y + (ny * b.length) / 2 };
            const [across, along] = edge.horizontal ? [at.y, at.x] : [at.x, at.y];
            if (Math.abs(across - edge.line) < 0.01 && along > edge.from && along < edge.to) flush.push(`${room.name} at ${along.toFixed(2)}`);
          }
        }
    expect(flush).toEqual([]);
  }
  expect(walls).toBeGreaterThan(0);
});
