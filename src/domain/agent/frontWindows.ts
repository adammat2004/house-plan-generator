import type { PlanCommand } from "../commands";
import type { EnvelopeSide } from "../geometry/envelope";
import { extensionWallIds } from "../exterior/extensions";
import { deriveLevelGeometry, openingHostIntervals, roomFaceIndices } from "../geometry/derive";
import { findFaceIndexContaining } from "../geometry/faces";
import { roundToPrecision } from "../geometry/numeric";
import { pointAtParam } from "../geometry/walls";
import type { Id, Level } from "../plan/types";
import { wallsFacing } from "./exteriorTools";

/**
 * Lays a floor's front windows out the way a photo shows them: so many,
 * evenly across the front, clear of the doors, corners and inside walls.
 * The rooms decide the plan's own windows, which leaves a front with one
 * window or none; a photo is mostly its front. A room whose only window is
 * at the front keeps one, so none goes dark.
 */

type Span = [number, number];
interface Section {
  wallId: Id;
  span: Span;
  hadWindow: boolean;
}
interface Placed {
  section: Section;
  offset: number;
  width: number;
}

/** Clear wall kept beside a corner, an inside wall or a door, and between two windows, m. */
const EDGE = 0.15;
const BETWEEN = 0.4;
const MIN_WIDTH = 0.6;
const MAX_FRONT_WINDOWS = 9;

/** Where a window `width` wide goes in a section, as near `centre` as it can be; null when it doesn't fit. */
function fit(section: Section, centre: number, width: number, placed: Placed[], between: number): number | null {
  const taken = placed.filter((p) => p.section.wallId === section.wallId).map((p): Span => [p.offset - between, p.offset + p.width + between]);
  const [lo, hi] = [section.span[0] + EDGE, section.span[1] - EDGE - width];
  if (hi < lo - 1e-9) return null;
  const clamp = (v: number) => Math.min(hi, Math.max(lo, v));
  const options = [centre - width / 2, ...taken.flatMap(([a, b]) => [a - width, b])].map(clamp);
  const free = options.filter((o) => taken.every(([a, b]) => o + width <= a + 1e-6 || o >= b - 1e-6));
  return free.length ? free.reduce((best, o) => (Math.abs(o + width / 2 - centre) < Math.abs(best + width / 2 - centre) ? o : best)) : null;
}

/** The windows on `walls` whose room has no other window, on another side of the house. */
function onlyLight(level: Level, geometry: ReturnType<typeof deriveLevelGeometry>, walls: readonly Id[]): Set<Id> {
  const roomFaces = new Set(roomFaceIndices(level).values());
  const windows = Object.values(level.openings).filter((o) => o.kind === "window");
  const faceOf = new Map<Id, number>();
  for (const w of windows) {
    const axis = geometry.axes.get(w.wallId);
    if (!axis) continue;
    const p = pointAtParam(axis, w.offset + w.width / 2);
    for (const side of [1, -1]) {
      const reach = side * (axis.wall.thickness / 2 + 0.3);
      const face = findFaceIndexContaining(geometry.faces, { x: p.x + axis.normal.x * reach, y: p.y + axis.normal.y * reach });
      if (face !== null && face !== undefined && roomFaces.has(face)) faceOf.set(w.id, face);
    }
  }
  const litElsewhere = new Set(windows.filter((w) => !walls.includes(w.wallId)).map((w) => faceOf.get(w.id)));
  return new Set(windows.filter((w) => walls.includes(w.wallId) && !(faceOf.has(w.id) && litElsewhere.has(faceOf.get(w.id)))).map((w) => w.id));
}

/** `besideDoor` is the wall kept clear either side of a door, for a porch to stand in. */
export function frontWindowCommands(level: Level, front: EnvelopeSide, count: number, shutters: boolean, idPrefix: string, besideDoor = 0): { commands: PlanCommand[]; made: number } {
  const wanted = Math.min(MAX_FRONT_WINDOWS, Math.round(count));
  const geometry = deriveLevelGeometry(level);
  // An extension keeps its own glazing.
  const added = extensionWallIds(level);
  const walls = wallsFacing(level, front).filter((id) => !added.has(id));
  const openings = Object.values(level.openings);
  const windows = openings.filter((o) => o.kind === "window" && walls.includes(o.wallId));
  const total = walls.reduce((sum, id) => sum + (geometry.axes.get(id)?.length ?? 0), 0);
  if (wanted < 1 || total <= 0) return { commands: [], made: windows.length };

  const needed = onlyLight(level, geometry, walls);
  const sections: Section[] = [];
  const slots: Array<{ wallId: Id; centre: number }> = [];
  const doors = openings.filter((o) => o.kind === "door" && walls.includes(o.wallId));
  // A door takes a place in the row, as on a real front: two windows and a door are three evenly spaced things.
  const places = wanted + doors.length;
  let along = 0;
  for (const wallId of walls) {
    const length = geometry.axes.get(wallId)!.length;
    const onWall = doors.filter((d) => d.wallId === wallId);
    for (const span of openingHostIntervals(geometry, wallId)) {
      const hadWindow = windows.some((w) => needed.has(w.id) && w.wallId === wallId && w.offset + w.width / 2 > span[0] && w.offset + w.width / 2 < span[1]);
      // Doors split the stretch; the widest part speaks for the room.
      const parts: Span[] = [];
      let from = span[0];
      for (const d of onWall.filter((x) => x.offset >= span[0] - 1e-6 && x.offset <= span[1]).sort((a, b) => a.offset - b.offset)) {
        parts.push([from, d.offset - besideDoor]);
        from = d.offset + d.width + besideDoor;
      }
      parts.push([from, span[1]]);
      const widest = parts.reduce((a, b) => (b[1] - b[0] > a[1] - a[0] ? b : a));
      for (const part of parts) sections.push({ wallId, span: part, hadWindow: hadWindow && part === widest });
    }
    const n = Math.round(((along + length) / total) * places) - Math.round((along / total) * places);
    along += length;
    const centres = Array.from({ length: n }, (_, i) => ((i + 0.5) * length) / n);
    for (const d of onWall) {
      if (!centres.length) break;
      const at = d.offset + d.width / 2;
      const nearest = centres.reduce((best, c, i) => (Math.abs(c - at) < Math.abs(centres[best] - at) ? i : best), 0);
      centres.splice(nearest, 1);
    }
    slots.push(...centres.map((centre) => ({ wallId, centre })));
  }

  // A shutter is half its window's width, so a shuttered window takes up twice its own.
  const usual = Math.max(MIN_WIDTH, Math.min(1.2, (total / places) * (shutters ? 0.42 : 0.5)));
  const placed: Placed[] = [];
  const place = (among: Section[], centre: number): boolean => {
    for (const width of [usual, 0.9, MIN_WIDTH].filter((w) => w <= usual + 1e-9)) {
      const found = among.map((section) => ({ section, offset: fit(section, centre, width, placed, shutters ? width + 0.3 : BETWEEN), width })).filter((p): p is Placed => p.offset !== null);
      if (!found.length) continue;
      placed.push(found.reduce((a, b) => (Math.abs(b.offset + width / 2 - centre) < Math.abs(a.offset + width / 2 - centre) ? b : a)));
      return true;
    }
    return false;
  };
  for (const section of sections.filter((s) => s.hadWindow)) {
    // The slot nearest this room is the one that lights it.
    const mine = slots.filter((s) => s.wallId === section.wallId);
    const [lo, hi] = section.span;
    const away = (c: number) => Math.max(lo - c, c - hi, 0);
    const slot = mine.length ? mine.reduce((a, b) => (away(b.centre) < away(a.centre) ? b : a)) : null;
    if (!place([section], slot?.centre ?? (lo + hi) / 2)) return { commands: [], made: windows.length };
    if (slot) slots.splice(slots.indexOf(slot), 1);
  }
  for (const slot of slots) if (placed.length < wanted) place(sections.filter((s) => s.wallId === slot.wallId), slot.centre);

  const wallHeight = (id: Id) => level.walls[id].height;
  const commands: PlanCommand[] = [
    ...windows.map((w): PlanCommand => ({ type: "deleteOpening", openingId: w.id })),
    ...placed.map((p, i): PlanCommand => {
      const height = Math.min(1.3, wallHeight(p.section.wallId) - 1.1);
      return {
        type: "addOpening",
        levelId: level.id,
        opening: { id: `${idPrefix}front${i}`, kind: "window", wallId: p.section.wallId, offset: roundToPrecision(p.offset), width: roundToPrecision(p.width), height: roundToPrecision(height), sillHeight: 0.9 },
      };
    }),
  ];
  return { commands, made: placed.length };
}
