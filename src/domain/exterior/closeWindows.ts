import { roomAtPoint } from "../design/analysis";
import type { Ground, Level } from "../plan/types";
import { deriveLevelGeometry } from "../geometry/derive";
import { groundRect, windowsFaced } from "./grounds";

/** The windows a garage stands right in front of, in words to follow "Added a garage", or nothing when it's clear of them all. */
export function closeWindowNote(level: Level, garage: Pick<Ground, "position" | "facing" | "width" | "depth">): string {
  const faced = windowsFaced(level, groundRect(garage));
  if (!faced.length) return "";
  const axes = deriveLevelGeometry(level).axes;
  const rooms = new Set(
    faced.map(({ window: w }) => {
      const axis = axes.get(w.wallId)!;
      const [s, inside] = [w.offset + w.width / 2, axis.wall.thickness / 2 + 0.2];
      const id = roomAtPoint(level, { x: axis.start.x + axis.dir.x * s + axis.normal.x * inside, y: axis.start.y + axis.dir.y * s + axis.normal.y * inside });
      return id ? level.rooms[id].name.toLowerCase() : "house";
    }),
  );
  const nearest = Math.min(...faced.map((f) => f.gap));
  const names = [...rooms].map((r) => `the ${r}`).join(" and ");
  return ` It stands ${nearest.toFixed(1)} m in front of ${faced.length > 1 ? "windows" : "a window"} of ${names}, which will get less light.`;
}
