import { describe, expect, it } from "vitest";
import { roomConnections } from "@/domain/design/analysis";
import { moveDoors, reached } from "@/domain/design/moveDoors";
import { AXIS, addWall, apply, level, newHouse, rooms } from "../helpers";

describe("moving doors off a hall", () => {
  const house = () => {
    const doc = addWall(newHouse(), "w", [AXIS.west, 4], [AXIS.east, 4]);
    return apply(doc, { type: "addOpening", opening: { id: "door", kind: "door", wallId: "w", offset: 1, width: 0.9, height: 2.1, hinge: "start", swingSide: "left" } });
  };

  it("hangs a door again on the same wall, clear of the space wanted", () => {
    const doc = house();
    const [hall, room] = rooms(doc);
    const avoid = { minX: 0.3, maxX: 4, minY: 3, maxY: 3.95 };
    const moved = moveDoors(doc, 0, hall.id, ["door"], [avoid], "m")!;
    const doors = roomConnections(level(moved.document), hall.id).filter((c) => c.kind === "door");
    expect(doors).toHaveLength(1);
    expect(level(moved.document).openings.door).toBeUndefined();
    expect(moved.hallZones[0].minX).toBeGreaterThanOrEqual(4);
    expect(reached(level(moved.document), hall.id).has(room.id)).toBe(true);
  });

  it("gives up when the wall has no space left or the room is pinned", () => {
    const doc = house();
    const [hall, room] = rooms(doc);
    expect(moveDoors(doc, 0, hall.id, ["door"], [{ minX: 0, maxX: 8, minY: 3, maxY: 3.95 }], "m")).toBeNull();
    const pinned = apply(doc, { type: "updateRoom", roomId: room.id, changes: { locked: true } });
    expect(moveDoors(pinned, 0, hall.id, ["door"], [], "m")).toBeNull();
  });
});
