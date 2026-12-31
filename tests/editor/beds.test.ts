import { describe, expect, it } from "vitest";
import { overlapArea, pointInPolygon, rectToPolygon } from "@/domain/geometry/polygons";
import { buildGarden } from "@/editor/rendering/scene/garden";
import { gardenBeds, plantBeds } from "@/editor/rendering/three/beds";
import { level, newHouse } from "../helpers";

describe("flower beds", () => {
  const site = buildGarden(level(newHouse()))!;

  it("lie on the lawn, clear of paving", () => {
    const beds = gardenBeds(site, []);
    expect(beds.length).toBeGreaterThan(0);
    for (const bed of beds) for (const paved of [...site.path, ...site.terrace, ...site.apron, ...site.hedges]) expect(overlapArea(bed, paved)).toBeLessThan(1e-3);
  });

  it("make way for whatever is built in the garden", () => {
    const { minX, maxX, minY, maxY } = site.plot;
    const extension = { minX: (minX + maxX) / 2 - 2, maxX: (minX + maxX) / 2 + 2, minY, maxY };
    for (const bed of gardenBeds(site, [extension])) expect(overlapArea(bed, rectToPolygon(extension))).toBeLessThan(1e-3);
  });

  it("are planted the same way each time, inside the beds", () => {
    const beds = gardenBeds(site, []);
    const spots = plantBeds(beds, site);
    expect(new Set(spots.map((s) => s.kind))).toEqual(new Set(["shrub", "flower", "grasses"]));
    expect(spots.every((s) => beds.some((b) => pointInPolygon(b, s)))).toBe(true);
    expect(plantBeds(beds, site)).toEqual(spots);
  });
});
