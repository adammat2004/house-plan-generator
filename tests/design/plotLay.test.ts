import { describe, expect, it } from "vitest";
import { onPlot, placeGround, groundRect, plotRound } from "@/domain/exterior/grounds";
import { gapsOf, houseSideFacing, layOf, moveEdge, moveGarden, moveStreet, slideHouse, streetward, toPlan, toPlot, turnHouse } from "@/domain/exterior/plotLay";
import { generationPlot, siteSchema, type Site } from "@/domain/project/site";
import { level, newHouse } from "../helpers";

// 8 m along the street, 12 m deep, the back to the north.
const house = level(newHouse(8, 12));
const lay = (site?: Site) => layOf(house, site)!;
const setbacks = { front: 6, side: 1, rear: 11 };
const plotted: Site = { setbacks, plot: { width: 20, depth: 34 }, north: 30 };

describe("how the house lies on its plot", () => {
  it("has the street square in front and the garden behind until it's moved", () => {
    expect(houseSideFacing(lay(), "front")).toBe("south");
    expect(gapsOf(lay())).toEqual({ front: 5, left: 4.5, right: 4.5, rear: 9 });
  });

  it("turns clockwise: a quarter turn brings the house's east side to the street", () => {
    const site = turnHouse(undefined, house, 90);
    expect(houseSideFacing(lay(site), "front")).toBe("east");
    expect(streetward(lay(site))).toEqual({ x: 1, y: 0 });
    // Up the plan is now east, so north is a quarter turn back.
    expect(turnHouse(plotted, house, 90).north).toBe(300);
  });

  it("keeps the plot and the house's middle where they are at any angle, and comes back", () => {
    const before = lay(plotted);
    let site: Site = plotted;
    for (const to of [20, 47, 90, 133, 270, 0]) {
      site = turnHouse(site, house, to);
      const now = lay(site);
      expect(now.plot.minX).toBeCloseTo(before.plot.minX, 1);
      expect(now.plot.maxY).toBeCloseTo(before.plot.maxY, 1);
      expect(site.plot).toEqual(plotted.plot);
    }
    expect(site.north).toBeCloseTo(30);
    siteSchema.parse(site);
  });

  it("goes from the plan to the plot and back", () => {
    const at = lay(turnHouse(undefined, house, 35));
    const p = toPlan(at, toPlot(at, { x: 3, y: -7 }));
    expect(p.x).toBeCloseTo(3);
    expect(p.y).toBeCloseTo(-7);
  });

  it.each([undefined, plotted])("moves the street to any side of the house, the boundaries staying round it", (from) => {
    for (const side of ["east", "north", "west", "south"] as const) {
      const site = moveStreet(from, lay(from), side);
      expect(houseSideFacing(lay(site), "front")).toBe(side);
      siteSchema.parse(site);
    }
    if (!from) return;
    const site = moveStreet(from, lay(from), "east");
    expect(plotRound(house, site)!.plot).toEqual(plotRound(house, from)!.plot);
    expect(site.plot).toEqual({ width: 34, depth: 20 });
    // The garden stays behind the house, which is to one side as seen from the street.
    expect(houseSideFacing(lay(site), lay(site).garden)).toBe("north");
  });

  it("puts the garden opposite when the street takes its side", () => {
    const site = moveStreet(undefined, lay(), "north");
    expect(lay(site).garden).toBe("rear");
    expect(houseSideFacing(lay(site), "rear")).toBe("south");
  });

  it("puts the garden at a side by moving the house toward the other", () => {
    expect(gapsOf(lay(moveGarden(undefined, "left"))).left).toBe(9);
    const g = gapsOf(lay(moveGarden(plotted, "left")));
    expect(g.right).toBeCloseTo(1);
    expect(g.left).toBeGreaterThan(g.right);
  });

  it("moves one boundary and leaves the others, making the plot its own", () => {
    const site = moveEdge(undefined, lay(), "right", 12);
    expect(gapsOf(lay(site))).toEqual({ front: 5, left: 4.5, right: 12, rear: 9 });
    expect(lay(site).given).toBe(true);
    // Never through the house, and layouts as big as this one still fit.
    expect(gapsOf(lay(moveEdge(site, lay(site), "rear", -3))).rear).toBe(1);
    const room = generationPlot({ site: moveEdge(site, lay(site), "rear", 2) })!;
    expect(room.maxDepth).toBeGreaterThanOrEqual(12);
  });

  it("slides the house on its plot, and not off it", () => {
    const site = slideHouse(plotted, lay(plotted), { right: 100, back: 2 });
    const [was, now] = [gapsOf(lay(plotted)), gapsOf(lay(site))];
    expect(now.right).toBeCloseTo(1);
    expect(now.front).toBeCloseTo(was.front + 2);
    expect(site.plot).toEqual(plotted.plot);
  });

  it("gives new layouts the room as the turned house measures it", () => {
    expect(generationPlot({ site: plotted })).toEqual({ maxWidth: 18, maxDepth: 17 });
    expect(generationPlot({ site: { ...plotted, place: { turn: 90 } } })).toEqual({ maxWidth: 17, maxDepth: 18 });
    const askew = generationPlot({ site: { ...plotted, place: { turn: 45 } } })!;
    expect(askew.maxWidth!).toBeLessThan(13);
  });

  it("puts a new garage and drive by the street, on the plot", () => {
    for (const turn of [0, 90, 180, 270, 30]) {
      const site: Site = { setbacks, plot: { width: 40, depth: 50 }, place: { turn } };
      const round = plotRound(house, site)!;
      const garage = placeGround(house, "garage", { site });
      if (typeof garage === "string") throw new Error(garage);
      expect(garage.facing).toBe(round.street);
      expect(onPlot(round, groundRect(garage))).toBe(true);
    }
  });
});
