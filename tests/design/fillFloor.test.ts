import { describe, expect, it } from "vitest";
import { validateDocument } from "@/domain/commands";
import { roomConnections } from "@/domain/design/analysis";
import { addFilledFloor, type FilledFloor } from "@/domain/design/fillFloor";
import { assessHouseSense } from "@/domain/design/houseSense";
import { ROOM_RULES } from "@/domain/design/roomRules";
import { furnitureIssues } from "@/domain/furniture/issues";
import { levelKeepOut } from "@/domain/geometry/stairs";
import type { PlanDocument } from "@/domain/plan/types";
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

describe("a new floor comes with rooms", () => {
  it.each(HOUSES)("over %s: reachable, lit, furnished rooms, and the floor below left as it was", (_name, make) => {
    const before = make();
    const { document, filled } = fill(before);
    expect(filled).toBe(true);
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
    // Below, only furniture in the way of the stairs has moved.
    before.levels.forEach((level, i) => {
      expect(document.levels[i].walls).toEqual(level.walls);
      expect(document.levels[i].rooms).toEqual(level.rooms);
      expect(document.levels[i].openings).toEqual(level.openings);
      expect(furnitureIssues(document.levels[i], levelKeepOut(document, level.id)).size).toBeLessThanOrEqual(furnitureIssues(level, levelKeepOut(before, level.id)).size);
    });
    expect(furnitureIssues(top, levelKeepOut(document, top.id)).size).toBe(0);
    expect(Object.keys(top.furniture).length).toBeGreaterThan(0);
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
  });

  it.each([1, 2, 3])("gives it %i bedrooms when asked", (count) => {
    expect(bedrooms(fill(generated(1, "rectangle"), { bedrooms: count }).document, 1)).toBe(count);
  });
});
