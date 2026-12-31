import { expect, it } from "vitest";
import { DEFAULT_BRIEF } from "@/domain/brief/schema";
import { planLayouts } from "@/domain/design/stripPlanner";
import { flightsOf, roomCameraPose } from "@/editor/rendering/scene/roomCamera";
import { newHouse } from "../helpers";

it("shows the stairs from where they're stepped on, never from on them or over the well", () => {
  const brief = { ...DEFAULT_BRIEF, bedrooms: 3, storeys: 2 as const };
  const { candidates } = planLayouts({ intent: { action: "generate_layouts", brief, count: 3, footprint: "auto" }, source: newHouse(), brief, idPrefix: "c" });
  let seen = 0;
  for (const { document } of candidates) {
    for (const level of document.levels) {
      const flights = flightsOf(document, level.id);
      expect(flights.length).toBeGreaterThan(0);
      for (const room of Object.values(level.rooms)) {
        const pose = roomCameraPose(level, room.id, 1.5, flights);
        if (!pose) continue;
        for (const { bodies, way } of flights) {
          for (const r of bodies) expect(pose.eye.x > r.minX && pose.eye.x < r.maxX && pose.eye.y > r.minY && pose.eye.y < r.maxY, room.name).toBe(false);
          const [dx, dy] = [pose.target.x - pose.eye.x, pose.target.y - pose.eye.y];
          if (room.type === "hall" && (dx * way.x + dy * way.y) / Math.hypot(dx, dy) > 0.7) seen++;
        }
      }
    }
  }
  // Every hall and landing the stairs start from or arrive at.
  expect(seen).toBe(candidates.length * 2);
});
