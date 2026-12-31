import { describe, expect, it } from "vitest";
import { validateDocument } from "@/domain/commands";
import { roomConnections } from "@/domain/design/analysis";
import { addFilledFloor, filledText, type FilledFloor } from "@/domain/design/fillFloor";
import { assessHouseSense } from "@/domain/design/houseSense";
import { displacedText, makeWay } from "@/domain/design/makeWay";
import { reached } from "@/domain/design/moveDoors";
import { ROOM_RULES } from "@/domain/design/roomRules";
import { FURNITURE_CATALOG } from "@/domain/furniture/catalog";
import { furnitureIssues } from "@/domain/furniture/issues";
import { rectInRoom, roomContext } from "@/domain/furniture/layout";
import { levelKeepOut, risersFor, stairPlan } from "@/domain/geometry/stairs";
import { floorToFloor } from "@/domain/plan/levels";
import type { FurnitureKind, Level, PlanDocument } from "@/domain/plan/types";
import { projectFromRooms } from "@/domain/project/fromRooms";
import { buildTemplatePlan, PROJECT_TEMPLATES } from "@/domain/project/templates";
import { STARTING_BRIEF } from "@/home/drafts";
import { OUTLINES } from "../fixtures/outlines";
import { buildSamplePlan } from "../fixtures/samplePlan";
import { apply, newHouse, newOutlineHouse } from "../helpers";

const generated = (storeys: 1 | 2, houseShape: "rectangle" | "L" | "T" | "U") => {
  const made = projectFromRooms({ ...STARTING_BRIEF, storeys, houseShape }, { id: "p", idPrefix: "p", now: "2026-01-01T00:00:00Z", name: "House", count: 1 });
  if (!made.ok) throw new Error(made.message);
  return made.project.plans.at(-1)!.document;
};
const template = (id: string) => buildTemplatePlan(PROJECT_TEMPLATES.find((t) => t.id === id)!, "t")!;

const HOUSES: Array<[string, () => PlanDocument]> = [
  ["the sample bungalow", buildSamplePlan],
  ["a small empty house", () => newHouse(6, 7)],
  ["an empty house", () => newHouse(10, 8)],
  ["an empty L", () => newOutlineHouse([...OUTLINES.L])],
  ["an empty T", () => newOutlineHouse([...OUTLINES.T])],
  ["an empty U", () => newOutlineHouse([...OUTLINES.U])],
  ["a house with a notch", () => newOutlineHouse([...OUTLINES.notch])],
  ["the 3 bed bungalow", () => template("bungalow-3")],
  ["the L-shaped bungalow", () => template("l-bungalow-3")],
  ["a generated bungalow", () => generated(1, "rectangle")],
  ["a generated U", () => generated(1, "U")],
  ["a two-storey house", () => generated(2, "rectangle")],
  ["a two-storey L", () => generated(2, "L")],
];

const fill = (doc: PlanDocument, want?: { bedrooms?: number }): FilledFloor => {
  const added = addFilledFloor(doc, "new", want);
  if (!added.ok) throw new Error(added.issues[0].message);
  return added;
};
const bedrooms = (doc: PlanDocument, i: number) => Object.values(doc.levels[i].rooms).filter((r) => r.type === "bedroom" || r.type === "primary_bedroom").length;

/** What really became of the furniture below, by kind. */
function furnitureChanges(before: PlanDocument, after: PlanDocument) {
  const all = (doc: PlanDocument) => new Map(doc.levels.slice(0, before.levels.length).flatMap((l) => Object.entries(l.furniture)));
  const [was, now] = [all(before), all(after)];
  const label = (kind: FurnitureKind) => FURNITURE_CATALOG[kind].label.toLowerCase();
  const changed = [...was].filter(([id, f]) => now.has(id) && JSON.stringify(now.get(id)) !== JSON.stringify(f));
  return {
    added: [...now.keys()].filter((id) => !was.has(id)),
    moved: changed.filter(([id, f]) => now.get(id)!.kind === f.kind).map(([, f]) => label(f.kind)).sort(),
    smaller: changed.filter(([id, f]) => now.get(id)!.kind !== f.kind).map(([, f]) => label(f.kind)).sort(),
    removed: [...was].filter(([id]) => !now.has(id)).map(([, f]) => label(f.kind)).sort(),
  };
}

describe("a new floor comes with rooms", () => {
  it.each(HOUSES)("over %s: reachable, lit, furnished rooms, and stairs in a sensible place below", (_name, make) => {
    const before = make();
    const { document, filled, displaced, stairsIn, spaceFrom } = fill(before);
    expect(filled).toBe(true);
    const lower = (names: string[]) => names.map((n) => n.toLowerCase()).sort();
    expect(furnitureChanges(before, document)).toEqual({ added: [], moved: lower(displaced.moved), smaller: lower(displaced.smaller.map((x) => x.from)), removed: lower(displaced.removed) });
    expect(validateDocument(document)).toEqual([]);
    const top = document.levels.at(-1)!;
    const rooms = Object.values(top.rooms);
    expect(rooms.filter((r) => r.type === "hall").map((r) => r.name)).toEqual(["Landing"]);
    expect(bedrooms(document, document.levels.length - 1)).toBeGreaterThan(0);
    expect(rooms.some((r) => r.type === "bathroom")).toBe(true);
    // Everything is reached from the stairs, and rooms people live in have a window.
    const findings = assessHouseSense(document).findings.map((f) => f.message);
    expect(findings.filter((f) => /can't be reached|No stairs/.test(f))).toEqual([]);
    for (const room of rooms) if (ROOM_RULES[room.type].habitable) expect(roomConnections(top, room.id).some((c) => c.kind === "window"), room.name).toBe(true);
    // Names aren't used twice in the house.
    const names = document.levels.flatMap((l) => Object.values(l.rooms).map((r) => r.name)).filter((n) => /Bedroom|Bathroom/i.test(n));
    expect(new Set(names).size).toBe(names.length);
    // Below, rooms keep their names and outside walls, and only one may have given up space for the stairs.
    before.levels.forEach((level, i) => {
      const after = document.levels[i];
      const named = (l: Level) => Object.values(l.rooms).map((r) => r.name).sort();
      expect(named(after)).toEqual(named(level).filter((n) => !(spaceFrom && !spaceFrom.area && n === spaceFrom.name)));
      const outside = (l: Level) => Object.values(l.openings).filter((o) => level.envelope.wallIds.includes(o.wallId));
      expect(outside(after)).toEqual(outside(level));
      if (!stairsIn || i < before.levels.length - 1) {
        expect(after.walls).toEqual(level.walls);
        expect(after.openings).toEqual(level.openings);
      }
      expect(furnitureIssues(document.levels[i], levelKeepOut(document, level.id)).size).toBeLessThanOrEqual(furnitureIssues(level, levelKeepOut(before, level.id)).size);
    });
    expect(furnitureIssues(top, levelKeepOut(document, top.id)).size).toBe(0);
    expect(Object.keys(top.furniture).length).toBeGreaterThan(0);
  });

  it.each<[string, () => PlanDocument]>([
    ["the sample bungalow", buildSamplePlan],
    ["the 3 bed bungalow", () => template("bungalow-3")],
    ["the 4 bed bungalow", () => template("detached-4")],
    ["the L-shaped bungalow", () => template("l-bungalow-3")],
    ["the semi", () => template("semi-3")],
    ["a generated bungalow", () => generated(1, "rectangle")],
    ["a generated L", () => generated(1, "L")],
  ])("takes the stairs up from the hall of %s, not the middle of a living room", (_name, make) => {
    const before = make();
    const floor = fill(before);
    const ground = floor.document.levels[0];
    const hall = Object.values(ground.rooms).find((r) => r.name === floor.stairsIn)!;
    expect(hall.type).toBe("hall");
    const [stairs] = Object.values(floor.document.staircases!);
    const plan = stairPlan(stairs, risersFor(floorToFloor(floor.document, 0)));
    const floorOfHall = roomContext(ground, hall.id, new Set(Object.keys(ground.furniture)))!;
    for (const r of [...plan.footprint, plan.departure]) expect(rectInRoom(floorOfHall, r)).toBe(true);
    // Whoever gave up space keeps a room worth having, with its window, and everyone can still get about.
    if (floor.spaceFrom?.area) {
      const room = Object.values(ground.rooms).find((r) => r.name === floor.spaceFrom!.name)!;
      expect(floor.spaceFrom.area).toBeGreaterThanOrEqual(ROOM_RULES[room.type].minArea - 0.5);
      expect(roomConnections(ground, room.id).some((c) => c.kind === "window")).toBe(true);
    }
    expect(reached(ground, hall.id).size).toBe(Object.keys(ground.rooms).length);
    if (floor.spaceFrom) expect(filledText(floor)).toContain(floor.spaceFrom.name);
    if (floor.doorsMoved) expect(filledText(floor)).toMatch(/moved/);
  });

  it("keeps the dining table and says what moved for the stairs", () => {
    for (const make of [() => generated(1, "rectangle"), () => generated(1, "L"), () => template("bungalow-3"), () => template("detached-4")]) {
      const before = make();
      const floor = fill(before, { bedrooms: 2 });
      expect([...floor.displaced.removed, ...floor.displaced.smaller.map((x) => x.from)].filter((n) => /dining|kitchen|sofa/.test(n))).toEqual([]);
      for (const name of floor.displaced.moved) expect(filledText(floor)).toContain(name);
    }
    expect(displacedText({ moved: ["plant", "TV unit"], smaller: [{ from: "dining table for 6", to: "dining table for 4" }], removed: ["armchair", "armchair"] })).toBe(
      "To make way for them, the plant and the TV unit were moved, the dining table for 6 was swapped for a dining table for 4 and 2 of the armchairs were taken out.",
    );
    expect(displacedText({ moved: [], smaller: [], removed: [] })).toBe("");
  });

  it("takes a piece out only when the room has nowhere left for it, and a table for six becomes one for four first", () => {
    // A small living room with a big table: the stairs leave less floor than it needs.
    const table = { id: "table", kind: "dining_set_6", position: { x: 2, y: 2 }, rotation: 0, width: 1.9, depth: 1.8, height: 0.75 } as const;
    const doc = apply(newHouse(4.3, 4.3), { type: "replaceFurniture", remove: [], add: [table] });
    const level = doc.levels[0];
    const room = Object.keys(level.rooms)[0];
    const strip = (maxY: number) => [{ minX: 0.15, maxX: 4.15, minY: 0.15, maxY }];
    const way = (maxY: number) => makeWay(level, room, strip(maxY), { bodies: strip(maxY), zones: [] }, "m");
    expect(way(1.2)).toMatchObject({ moved: [], smaller: [{ from: "dining table for 6", to: "dining table for 4" }], removed: [] });
    expect(way(3)).toMatchObject({ moved: [], smaller: [], removed: ["dining table for 6"] });
  });

  it("carries each wall's facing up", () => {
    const bare = newHouse(10, 8);
    const [front, side] = bare.levels[0].envelope.wallIds;
    const faced = apply(bare, { type: "setWallFinish", wallIds: [front], finish: "stone" });
    const doc = apply(faced, { type: "setWallFinish", wallIds: [side], finish: "painted_brick", colour: "sage" });
    const top = fill(doc).document.levels[1];
    const facings = (level: Level) => level.envelope.wallIds.map((id) => [level.walls[id].finish, level.walls[id].finishColour]);
    expect(facings(top)).toEqual(facings(doc.levels[0]));
    expect(facings(top)[0][0]).toBe("stone");
  });

  it("carries the stairs on up in a house that has them", () => {
    const before = generated(2, "rectangle");
    const { document } = fill(before);
    const [stairs] = Object.values(document.staircases!);
    expect(Object.keys(document.staircases!)).toEqual(Object.keys(before.staircases!));
    expect(stairs).toMatchObject({ fromLevelId: before.levels[0].id, toLevelId: document.levels[2].id });
  });

  it("keeps clear of a pinned room and gives the same floor every time", () => {
    const sample = buildSamplePlan();
    const first = fill(sample);
    expect(fill(sample).document).toEqual(first.document);
    const room = Object.values(sample.levels[0].rooms).find((r) => r.name === first.stairsIn)!;
    const pinned = fill(apply(sample, { type: "updateRoom", roomId: room.id, changes: { locked: true } }));
    expect(pinned.stairsIn).not.toBe(room.name);
    // A pinned room gives up nothing either.
    const doc = template("bungalow-3");
    const giver = Object.values(doc.levels[0].rooms).find((r) => r.name === fill(doc).spaceFrom!.name)!;
    const kept = fill(apply(doc, { type: "updateRoom", roomId: giver.id, changes: { locked: true } }));
    expect(kept.spaceFrom?.name).not.toBe(giver.name);
    expect(kept.document.levels[0].rooms[giver.id].name).toBe(giver.name);
  });

  it.each([1, 2, 3])("gives it %i bedrooms when asked", (count) => {
    expect(bedrooms(fill(generated(1, "rectangle"), { bedrooms: count }).document, 1)).toBe(count);
  });
});

describe("a new floor's street front", () => {
  it.each(["rectangle", "L"] as const)("stands its windows over the windows and door below, bar one in a room that got none: %s", (shape) => {
    const { document } = fill(generated(1, shape));
    const [ground, top] = document.levels;
    const front = (level: Level, kinds = ["window"]) => Object.keys(level.rooms).flatMap((id) => roomConnections(level, id).filter((c) => kinds.includes(c.kind) && c.side === "south" && c.target.kind !== "room").map((c) => ({ id, o: level.openings[c.openingId] })));
    const centre = (level: Level, o: { wallId: string; offset: number; width: number }) => {
      const wall = level.walls[o.wallId];
      const [a, b] = [level.vertices[wall.startVertexId], level.vertices[wall.endVertexId]];
      return a.x + Math.sign(b.x - a.x) * (o.offset + o.width / 2);
    };
    const below = front(ground, ["window", "door"]).map((w) => centre(ground, w.o));
    const above = front(top);
    expect(above.length).toBeGreaterThan(0);
    const adrift = above.filter((w) => !below.some((x) => Math.abs(x - centre(top, w.o)) < 0.05));
    // A room given a window of its own had none from below.
    for (const w of adrift) expect(above.filter((x) => x.id === w.id)).toHaveLength(1);
    expect(adrift.length).toBeLessThan(above.length);
  });
});
