import { describe, expect, it } from "vitest";
import { buildGarden } from "@/editor/rendering/scene/garden";
import { fieldEdges, fieldsRound } from "@/editor/rendering/three/countryside";
import { level, newHouse } from "../helpers";

describe("the countryside round the plot", () => {
  const site = buildGarden(level(newHouse()))!;
  const fields = fieldsRound(site);

  it("keeps its hedgerows and trees off the plot and the street", () => {
    const street = (_x: number, y: number) => y < site.plot.minY && y > site.plot.minY - 12;
    const { bushes, trees } = fieldEdges(fields, street);
    expect(bushes.length).toBeGreaterThan(200);
    expect(trees.length).toBeGreaterThan(10);
    const { minX, maxX, minY, maxY } = site.plot;
    const astray = [...bushes, ...trees].filter(({ x, y }) => street(x, y) || (x > minX - 5 && x < maxX + 5 && y > minY - 5 && y < maxY + 5));
    expect(astray).toEqual([]);
  });

  it("is the same every time, and stays light enough to draw", () => {
    const once = fieldEdges(fields, () => false);
    expect(fieldEdges(fields, () => false)).toEqual(once);
    expect(once.bushes.length).toBeLessThan(4000);
  });
});
