import { describe, expect, it } from "vitest";
import { BRIEF_PRESETS } from "@/domain/brief/rooms";
import { DEFAULT_BRIEF, withPicks, type HouseBrief } from "@/domain/brief/schema";
import { validateDocument } from "@/domain/commands";
import { roomConnections, roomRegion, roomWalls } from "@/domain/design/analysis";
import { garagesOf, withoutGarages } from "@/domain/design/attachedGarage";
import { sizeCost } from "@/domain/design/layoutCost";
import { frontCost, streetFront, streetFrontCost } from "@/domain/design/streetFront";
import { planLayouts } from "@/domain/design/stripPlanner";
import { deriveLevelGeometry } from "@/domain/geometry/derive";
import { rectRing } from "@/domain/geometry/outline";
import type { LabeledRoom } from "@/domain/design/wingLayout";
import type { Level } from "@/domain/plan/types";
import { newHouse } from "../helpers";

const preset = (id: string): HouseBrief => withPicks(DEFAULT_BRIEF, BRIEF_PRESETS.find((p) => p.id === id)!.picks);
const plan = (brief: HouseBrief, count = 3) => planLayouts({ intent: { action: "generate_layouts", brief, count, footprint: "auto" }, source: newHouse(), brief, idPrefix: "f" });
const streetWindows = (l: Level) => Object.keys(l.rooms).flatMap((id) => roomConnections(l, id)).filter((c) => c.kind === "window" && c.side === "south" && c.target.kind !== "room");

describe("the street front", () => {
  it("has windows across it on every house sized from its rooms", () => {
    for (const p of BRIEF_PRESETS)
      for (const storeys of [1, 2] as const)
        for (const c of plan({ ...preset(p.id), storeys }).candidates) {
          const label = `${p.id} ${storeys} ${c.arrangement}`;
          expect(validateDocument(c.document), label).toEqual([]);
          // A narrow two-storey house may have one beside its front door, with more above.
          expect(streetWindows(c.document.levels[0]).length, label).toBeGreaterThanOrEqual(3 - storeys);
          expect(c.document.levels.flatMap(streetWindows).length, label).toBeGreaterThanOrEqual(storeys + 1);
        }
  });

  it("lines the window heads up", () => {
    for (const c of plan(preset("family-3")).candidates) {
      const level = c.document.levels[0];
      const heads = new Set(streetWindows(level).map((w) => level.openings[w.openingId]).map((o) => (o.kind === "window" ? +(o.sillHeight + o.height).toFixed(3) : 0)));
      expect([...heads], c.arrangement).toEqual([2.1]);
    }
  });

  it("charges a layout for service rooms on the street, not at the back", () => {
    const room = (type: LabeledRoom["type"], minY: number) => ({ key: type, name: type, kind: "zone", type, rects: [{ minX: 0, maxX: 6, minY, maxY: minY + 4 }] }) as unknown as LabeledRoom;
    const ring = rectRing({ minX: 0, maxX: 6, minY: 0, maxY: 8 });
    const cost = (back: LabeledRoom["type"], front: LabeledRoom["type"]) => frontCost([room(front, 0), room(back, 4)], ring, "north");
    expect(cost("bathroom", "living")).toBe(0);
    expect(cost("living", "bathroom")).toBeGreaterThan(0);
  });

  it("costs plan sense nothing with glass enough, and most when blank and all service rooms", () => {
    expect(streetFrontCost({ windows: 3, glazing: 0.4, service: 0 })).toBe(0);
    expect(streetFrontCost({ windows: 0, glazing: 0, service: 1 })).toBe(20);
    expect(streetFrontCost(null)).toBe(0);
    expect(streetFront({ ...plan(preset("starter"), 1).candidates[0].document.levels[0], rearWallId: undefined } as unknown as Level)).toBeNull();
  });
});

describe("garages with a generated house", () => {
  const cases = [["garage", 1, 3, 2.4], ["double_garage", 2, 5.4, 4.8]] as const;
  it.each(cases)("builds a %s on with room for its cars and a car door to the street", (pick, cars, minWidth, doorWidth) => {
    for (const storeys of [1, 2] as const) {
      const brief = preset("family-3");
      const result = plan(withPicks({ ...brief, storeys }, { ...brief.rooms, [pick]: 1 }));
      expect(result.candidates.length).toBeGreaterThan(0);
      for (const c of result.candidates) {
        const level = c.document.levels[0];
        expect(validateDocument(c.document), c.arrangement).toEqual([]);
        const garages = Object.values(level.rooms).filter((r) => r.type === "garage");
        expect(garages, c.arrangement).toHaveLength(1);
        expect(garages[0].name).toBe(cars === 2 ? "Double Garage" : "Garage");
        const south = roomWalls(level, garages[0].id).filter((w) => w.external && w.side === "south").reduce((sum, w) => sum + w.to - w.from, 0);
        expect(south, c.arrangement).toBeGreaterThanOrEqual(minWidth);
        expect(roomRegion(level, garages[0].id)!.clearArea / south, c.arrangement).toBeGreaterThanOrEqual(4.8);
        const carDoors = Object.values(level.openings).filter((o) => o.kind === "door" && o.garage);
        expect(carDoors, c.arrangement).toHaveLength(1);
        expect(carDoors[0].width).toBeGreaterThanOrEqual(doorWidth);
        expect(roomConnections(level, garages[0].id).find((x) => x.openingId === carDoors[0].id)?.side).toBe("south");
      }
    }
  });

  /** Every layout has one garage door, with none of the house's outside walls between it and the street. */
  const expectClearWay = (brief: HouseBrief, count: number, label: string) => {
    const result = plan(brief, count);
    expect(result.candidates.length, label).toBeGreaterThan(0);
    for (const c of result.candidates) {
      const level = c.document.levels[0];
      const { axes } = deriveLevelGeometry(level);
      const span = (from: number, to: number, wallId: string) => {
        const axis = axes.get(wallId)!;
        const xs = [from, to].map((s) => axis.start.x + axis.dir.x * s);
        return { lo: Math.min(...xs), hi: Math.max(...xs), y: Math.min(axis.start.y, axis.end.y) };
      };
      const doors = Object.values(level.openings).filter((o) => o.kind === "door" && o.garage);
      expect(doors, `${label} ${c.arrangement}`).toHaveLength(1);
      const door = span(doors[0].offset, doors[0].offset + doors[0].width, doors[0].wallId);
      const inFront = level.envelope.wallIds.map((w) => span(0, axes.get(w)!.length, w)).filter((w) => w.y < door.y - 0.3 && w.lo < door.hi - 0.05 && w.hi > door.lo + 0.05);
      expect(inFront, `${label} ${c.arrangement}`).toEqual([]);
    }
  };

  it.each(["L", "T", "U"] as const)("leaves the way to the garage door clear of the rest of a house that's %s-shaped", (houseShape) => {
    for (const id of ["family-3", "family-4"]) {
      const brief = preset(id);
      expectClearWay(withPicks({ ...brief, houseShape }, { ...brief.rooms, garage: 1 }), 3, id);
    }
  });

  it("leaves it clear in the four-bedroom house with a double garage described on Home", () => {
    const picks = { master_bedroom: 1, double_bedroom: 3, ensuite: 1, family_bathroom: 1, kitchen: 1, living_room: 1, double_garage: 1 };
    expectClearWay(withPicks({ ...DEFAULT_BRIEF, houseShape: "any" }, picks), 6, "described");
  });

  it("plans the house without its garage, on less floor", () => {
    const brief = withPicks({ ...DEFAULT_BRIEF, targetArea: 150 }, { ...DEFAULT_BRIEF.rooms, double_garage: 1 });
    expect(garagesOf(brief)).toMatchObject([{ cars: 2, name: "Double Garage" }]);
    const house = withoutGarages(brief);
    expect(garagesOf(house)).toEqual([]);
    expect(house.targetArea).toBe(120);
    expect(garagesOf({ ...brief, placements: { "double_garage#1": { u: 0.1, v: 0.5 } } } as HouseBrief)[0].side).toBe("left");
  });
});

describe("what room sizes cost a layout", () => {
  const bed = (type: "primary_bedroom" | "bedroom", area: number, target = 14) => ({ kind: "zone" as LabeledRoom["kind"], type, target, area });
  it("is nothing near the targets, and grows with an oversized room or a small master", () => {
    expect(sizeCost([bed("primary_bedroom", 15), bed("bedroom", 13)])).toBe(0);
    expect(sizeCost([bed("primary_bedroom", 12), bed("bedroom", 18)])).toBeGreaterThan(sizeCost([bed("primary_bedroom", 15), bed("bedroom", 18)]));
    expect(sizeCost([bed("bedroom", 40)])).toBeGreaterThan(sizeCost([bed("bedroom", 25)]));
  });
});
