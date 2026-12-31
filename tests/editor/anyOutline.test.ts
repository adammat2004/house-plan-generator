import { expect, it } from "vitest";
import { analyzeEnvelope } from "@/domain/geometry/envelope";
import { pointInRing, polygonArea } from "@/domain/geometry/polygons";
import { withPicks, DEFAULT_BRIEF } from "@/domain/brief/schema";
import { layoutsInside, roomsForArea, shellOf } from "@/domain/project/fromOutline";
import { buildBuildingModel } from "@/editor/rendering/three/buildingModel";
import { platesOver } from "@/editor/rendering/three/plates";
import { hippedRoof, roofSurfaces } from "@/editor/rendering/three/roofModel";

/** Whatever someone draws, the same every run: 3 to 10 corners round a middle, some on whole metres. */
function* drawn(count: number, seed: number) {
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < count; i++) {
    const corners = 3 + Math.floor(random() * 8);
    const outline = Array.from({ length: corners }, (_, j) => {
      const angle = ((j + random() * 0.7) / corners) * Math.PI * 2;
      const radius = 4 + random() * 9;
      const per = random() < 0.5 ? 1 : 10;
      return { x: Math.round((12 + Math.cos(angle) * radius) * per) / per, y: Math.round((12 + Math.sin(angle) * radius) * per) / per };
    });
    const shell = shellOf({ outline, garden: "north" }, { id: "drawn" });
    // Some are too sharp or narrow to be houses, and are refused.
    if (shell.ok) yield shell.plan;
  }
}

it("roofs and floors any outline", () => {
  let houses = 0;
  for (const plan of drawn(400, 7)) {
    const env = analyzeEnvelope(plan.levels[0]);
    if (!env.ok) throw new Error(env.message);
    houses++;
    const ring = env.info.outsideRing;
    const slopes = roofSurfaces(hippedRoof(ring, 2.7)).slopes.flatMap((s) => s.polygons);
    let missed = 0;
    for (let x = 0.4; x < 26; x += 1.3) for (let y = 0.4; y < 26; y += 1.3) if (pointInRing(ring, { x, y }) && !slopes.some((g) => pointInRing(g.outer, { x, y }))) missed++;
    expect(missed).toBe(0);
    expect(platesOver(ring).reduce((sum, p) => sum + (p.shape ? polygonArea(p.shape) : (p.rect.maxX - p.rect.minX) * (p.rect.maxY - p.rect.minY)), 0)).toBeCloseTo(env.info.grossArea, 2);
  }
  expect(houses).toBeGreaterThan(300);
});

it("fills any outline with rooms, and builds it in 3D", () => {
  for (const plan of drawn(10, 29)) {
    const env = analyzeEnvelope(plan.levels[0]);
    if (!env.ok) throw new Error(env.message);
    const [first] = layoutsInside(plan, withPicks(DEFAULT_BRIEF, roomsForArea(env.info.grossArea)), { count: 1, idPrefix: "f" }).candidates;
    expect(first).toBeDefined();
    expect(Object.keys(first.document.levels[0].rooms).length, `${env.info.grossArea} m²`).toBeGreaterThan(env.info.grossArea > 60 ? 3 : 0);
    expect(buildBuildingModel(first.document, { cutaway: false, roof: true } as never).boxes.length).toBeGreaterThan(10);
  }
});
