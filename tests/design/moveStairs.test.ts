import { describe, expect, it } from "vitest";
import { validateDocument } from "@/domain/commands";
import { roomAtPoint } from "@/domain/design/analysis";
import { addFilledFloor } from "@/domain/design/fillFloor";
import { assessHouseSense } from "@/domain/design/houseSense";
import { moveStairsToHall, movedStairsText, stairsOutOfHall } from "@/domain/design/moveStairs";
import { staircasePlan } from "@/domain/geometry/stairs";
import type { PlanDocument } from "@/domain/plan/types";
import { projectFromRooms } from "@/domain/project/fromRooms";
import { STARTING_BRIEF } from "@/home/drafts";
import { apply } from "../helpers";

const generated = (houseShape: "rectangle" | "L" | "U", n = 0): PlanDocument => {
  const made = projectFromRooms({ ...STARTING_BRIEF, storeys: 1, houseShape }, { id: "p", idPrefix: "p", now: "2026-01-01T00:00:00Z", name: "House", count: 5 });
  if (!made.ok) throw new Error(made.message);
  return made.project.plans.slice(1)[n].document;
};
/** A house as floors used to be added: the hall is pinned so the stairs go up from a living space, then let go again. */
function badlyPlaced(doc: PlanDocument): PlanDocument {
  const hall = Object.values(doc.levels[0].rooms).find((r) => r.type === "hall")!;
  const pin = (d: PlanDocument, locked: boolean) => apply(d, { type: "updateRoom", roomId: hall.id, changes: { locked } });
  const added = addFilledFloor(pin(doc, true), "old");
  if (!added.ok || !added.filled) throw new Error("no floor");
  return pin(added.document, false);
}
const startRoom = (doc: PlanDocument) => {
  const [stairs] = Object.values(doc.staircases!);
  const d = staircasePlan(doc, stairs).departure;
  return doc.levels[0].rooms[roomAtPoint(doc.levels[0], { x: (d.minX + d.maxX) / 2, y: (d.minY + d.maxY) / 2 })!];
};
const bedrooms = (doc: PlanDocument) => Object.values(doc.levels[1].rooms).filter((r) => r.type === "bedroom").length;

describe("moving stairs to the hall", () => {
  it.each([["rectangle", 0], ["rectangle", 1], ["L", 0], ["U", 1]] as const)("takes them out of a living space: %s %i", (shape, n) => {
    const before = badlyPlaced(generated(shape, n));
    expect(startRoom(before).type).not.toBe("hall");
    expect(stairsOutOfHall(before)!.room.id).toBe(startRoom(before).id);
    const moved = moveStairsToHall(before, "mv");
    if (!moved.ok) throw new Error(moved.reason);
    expect(startRoom(moved.document).type).toBe("hall");
    expect(stairsOutOfHall(moved.document)).toBeNull();
    expect(Object.keys(moved.document.staircases!)).toHaveLength(1);
    expect(validateDocument(moved.document)).toEqual([]);
    expect(assessHouseSense(moved.document).findings.map((f) => f.message).filter((m) => /can't be reached|No stairs/.test(m))).toEqual([]);
    expect(bedrooms(moved.document)).toBeGreaterThan(0);
    // The front door and the ground floor's outside windows stay.
    const outside = (doc: PlanDocument) => Object.values(doc.levels[0].openings).filter((o) => doc.levels[0].envelope.wallIds.includes(o.wallId));
    expect(outside(moved.document)).toEqual(outside(before));
    if (!moved.relaid) expect(moved.document.levels[1]).toEqual(before.levels[1]);
    expect(movedStairsText(moved, "first floor")).toMatch(moved.relaid ? /The first floor is laid out again round them: / : /The rooms on the first floor stay as they are/);
  });

  it("keeps a room's own name and paint when the floor above is laid out again", () => {
    const placed = badlyPlaced(generated("rectangle"));
    const room = Object.values(placed.levels[1].rooms).find((r) => r.type === "bedroom")!;
    const before = apply(placed, { type: "updateRoom", roomId: room.id, changes: { name: "Mia's room", wallColour: "sage" } });
    const moved = moveStairsToHall(before, "mv");
    if (!moved.ok) throw new Error(moved.reason);
    expect(moved.relaid).toBe(true);
    expect(Object.values(moved.document.levels[1].rooms).find((r) => r.name === "Mia's room")).toMatchObject({ type: "bedroom", wallColour: "sage" });
  });

  it("leaves a pinned room upstairs, and stairs already in the hall, alone", () => {
    const placed = badlyPlaced(generated("rectangle"));
    const room = Object.values(placed.levels[1].rooms).find((r) => r.type === "bedroom")!;
    const pinned = moveStairsToHall(apply(placed, { type: "updateRoom", roomId: room.id, changes: { locked: true } }), "mv");
    expect(pinned).toMatchObject({ ok: false, reason: expect.stringContaining(room.name) });
    const good = addFilledFloor(generated("rectangle"), "new");
    expect(good.ok && stairsOutOfHall(good.document)).toBeNull();
    expect(good.ok && moveStairsToHall(good.document, "mv").ok).toBe(false);
  });
});
