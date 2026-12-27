import { applyCommand } from "../commands/apply";
import type { PlanCommand } from "../commands/types";
import { furnitureRect, rectOverlapArea } from "../furniture/geometry";
import { rectInRoom, roomContext, type RoomContext } from "../furniture/layout";
import { deriveLevelGeometry, type LevelGeometry } from "../geometry/derive";
import { roundToPrecision } from "../geometry/numeric";
import { analyzeEnvelope } from "../geometry/envelope";
import { STAIR_PRESET } from "../plan/defaults";
import { floorToFloor } from "../plan/levels";
import { risersFor, stairPlan } from "../geometry/stairs";
import type { Rect } from "../geometry/vector";
import type { Id, PlanDocument, RoomType } from "../plan/types";
import { roomConnections, roomWalls } from "./analysis";
import { hangDoor, reached } from "./moveDoors";
import { ROOM_RULES } from "./roomRules";
import { centre, rectInRing, shifted, STAIR_BASE, STAIR_SHAPES, type StairSpot } from "./stairSpots";

/**
 * Room for stairs off a hall too narrow to hold them: a stretch of the hall's
 * inner wall steps back into the room beside it, as in a real loft or storey
 * conversion, and the stairs stand in the recess, opening onto the hall. The
 * room gives up the corner it can best spare and keeps a window and a sensible
 * size. Doors in the way go, and it gets one of its own off the hall instead.
 */

/** What it costs a room to give up space for the stairs; the rest never do. */
const GIVES: Partial<Record<RoomType, number>> = { living: 0, kitchen_dining: 0.5, dining: 1, unspecified: 1, other: 1, bedroom: 2, primary_bedroom: 2.5, office: 2.5, kitchen: 3 };
/** What it costs to give a small room up altogether. */
const GIVEN_UP: Partial<Record<RoomType, number>> = { storage: 1.5, utility: 7.5 };
/** Pieces plumbed in, which are best left where they are. */
const FIXED: ReadonlySet<string> = new Set(["kitchen_run", "kitchen_island", "worktop"]);
/** A strip left behind the stairs narrower than this is no use to the room, so the recess takes it in, m. */
const SCRAP = 1.2;
/** The least useful width of what's left beside or behind the recess, m. */
const NOOK = 1.2;
/** The usual tread, and a shorter one (still a comfortable stair) for where that won't fit, with what it costs. */
const GOINGS = [
  { going: STAIR_PRESET.going, cost: 0 },
  { going: 0.23, cost: 0.5 },
];
/** What moving a door costs. */
const REHUNG = 0.6;
const STEP = 0.3;
const TOL = 0.006;
/** Most recesses built, and most of the same room, shape and direction. */
const MAX_RECESSES = 24;
const MAX_ALIKE = 2;

/** A rectangle by its extent along a wall and away from it. */
interface Span {
  from: number;
  to: number;
  near: number;
  far: number;
}

const minus = (a: Rect, b: Rect) => Math.max(0, (a.maxX - a.minX) * (a.maxY - a.minY) - rectOverlapArea(a, b));

/** The centre line of the wall with a face here, or null: `sign` is the way from the floor into the wall. */
function wallBehind(geometry: LevelGeometry, horizontal: boolean, face: number, sign: number, from: number, to: number): number | null {
  for (const axis of geometry.axes.values()) {
    if ((axis.orientation === "horizontal") !== horizontal || Math.abs(axis.line - (sign * axis.wall.thickness) / 2 - face) > TOL) continue;
    if (Math.min(axis.max, Math.max(from, to)) - Math.max(axis.min, Math.min(from, to)) > 0.1) return axis.line;
  }
  return null;
}

/** Places for stairs in a recess off the hall of floor `from`, up to the floor above it, best first. */
export function stairRecesses(doc: PlanDocument, from: number, prefix: string): StairSpot[] {
  const above = analyzeEnvelope(doc.levels[from + 1]);
  if (!above.ok) return [];
  const inside = above.info.insideRing;
  const middle = centre(above.info.axisRect);
  const risers = risersFor(floorToFloor(doc, from));
  const level = doc.levels[from];
  const geometry = deriveLevelGeometry(level);
  const everything = new Set(Object.keys(level.furniture));
  const contexts = new Map<Id, RoomContext | null>();
  const contextOf = (id: Id) => {
    if (!contexts.has(id)) contexts.set(id, roomContext(level, id, everything));
    return contexts.get(id)!;
  };
  const doorIds = Object.values(level.openings).filter((o) => o.kind === "door").map((o) => o.id);
  const inner = new Map<Id, Set<Id>>();
  const ownDoors = (id: Id) => {
    if (!inner.has(id)) inner.set(id, new Set(roomConnections(level, id).filter((c) => c.kind === "door" && c.target.kind === "room").map((c) => c.openingId)));
    return inner.get(id)!;
  };
  const found: Array<{ spot: Omit<StairSpot, "altered">; giver: Id; moved: Rect; whole: boolean; command: PlanCommand; lifted: Id[]; alike: string; at: number }> = [];

  for (const hall of Object.values(level.rooms)) {
    if (hall.type !== "hall" || hall.locked) continue;
    const hallCtx = contextOf(hall.id);
    if (!hallCtx) continue;
    for (const wall of roomWalls(level, hall.id)) {
      if (wall.external) continue;
      const axis = geometry.axes.get(wall.wallId)!;
      const horizontal = axis.orientation === "horizontal";
      const out = wall.side === "north" || wall.side === "east" ? 1 : -1;
      const half = axis.wall.thickness / 2;
      const hallFace = roundToPrecision(axis.line - out * half);
      const rectOf = (s: Span): Rect => {
        const [lo, hi] = [Math.min(s.near, s.far), Math.max(s.near, s.far)];
        return horizontal ? { minX: s.from, maxX: s.to, minY: lo, maxY: hi } : { minX: lo, maxX: hi, minY: s.from, maxY: s.to };
      };
      const spanOf = (r: Rect): Span => {
        const [a, b, c, d] = horizontal ? [r.minX, r.maxX, r.minY, r.maxY] : [r.minY, r.maxY, r.minX, r.maxX];
        return { from: a, to: b, near: out > 0 ? c : d, far: out > 0 ? d : c };
      };
      for (const room of Object.values(level.rooms)) {
        const whole = GIVEN_UP[room.type] !== undefined;
        const cost = GIVES[room.type] ?? GIVEN_UP[room.type];
        if (cost === undefined || room.locked || room.id === hall.id) continue;
        const ctx = contextOf(room.id);
        if (!ctx || (whole && !ctx.rect)) continue;
        for (const edge of ctx.edges) {
          if (edge.horizontal !== horizontal || Math.abs(edge.line - (axis.line + out * half)) > TOL || (horizontal ? edge.normal.y : edge.normal.x) !== -out) continue;
          const [lo, hi] = [Math.max(edge.from, wall.from), Math.min(edge.to, wall.to)];
          if (hi - lo < STAIR_BASE.width || (whole && (hi - lo < edge.to - edge.from - TOL || edge.to - edge.from < (horizontal ? ctx.bounds.maxX - ctx.bounds.minX : ctx.bounds.maxY - ctx.bounds.minY) - TOL))) continue;
          // How far the room goes back from the hall.
          const back = horizontal ? (out > 0 ? ctx.bounds.maxY : ctx.bounds.minY) : out > 0 ? ctx.bounds.maxX : ctx.bounds.minX;
          const [endA, endB] = [wallBehind(geometry, !horizontal, lo, -1, edge.line, back), wallBehind(geometry, !horizontal, hi, 1, edge.line, back)];

          for (const tread of GOINGS) for (const form of STAIR_SHAPES) for (const rotation of [0, 90, 180, 270] as const) {
            const stairs = { ...STAIR_BASE, going: tread.going, fromLevelId: level.id, ...form, rotation };
            const origin = stairPlan({ ...stairs, id: "", toLevelId: "", foot: { x: 0, y: 0 } }, risers);
            const [body, foot] = [spanOf(origin.bounds), spanOf(origin.departure)];
            // Onto the stairs straight from the hall, or from the recess where it's open to the hall.
            const straightOn = Math.abs(foot.far - body.near) < TOL;
            if (!straightOn && Math.abs(foot.near - body.near) > TOL) continue;
            const long: Span = straightOn ? body : { ...body, from: Math.min(body.from, foot.from), to: Math.max(body.to, foot.to) };
            const length = long.to - long.from;
            if (length > hi - lo + TOL) continue;
            const places = new Set([lo, roundToPrecision(hi - length)]);
            for (let s = lo + STEP; s < hi - length; s += STEP) places.add(roundToPrecision(s));
            for (const s of places) {
              const move: [number, number] = horizontal ? [s - long.from, hallFace - body.near] : [hallFace - body.near, s - long.from];
              const footprint = origin.footprint.map((r) => shifted(r, ...move));
              const departure = shifted(origin.departure, ...move);
              const arrival = shifted(origin.arrival, ...move);
              if (![arrival, ...footprint].every((r) => rectInRing(r, inside)) || (straightOn && !rectInRoom(hallCtx, departure))) continue;
              const end = s + length;
              const depth = Math.abs(body.far - body.near);
              const spare = Math.abs(back - hallFace) - depth;
              const through = whole || spare < SCRAP;
              const taken: Span = { from: whole ? lo : s, to: whole ? hi : end, near: hallFace, far: through ? back : hallFace + out * depth };
              const [atA, atB] = [endA !== null && Math.abs(taken.from - lo) < TOL, endB !== null && Math.abs(taken.to - hi) < TOL];
              const gaps = [atA ? Infinity : s - edge.from, atB ? Infinity : edge.to - end, through ? Infinity : spare];
              if (spare < -TOL || gaps.some((g) => g < NOOK)) continue;
              const inRoom = rectOf({ ...taken, near: edge.line });
              if (!rectInRoom(ctx, inRoom)) continue;
              // Zones come in pairs, one each side of every door on the floor.
              const lifted = whole ? [...ownDoors(room.id)] : [...new Set(ctx.doorZones.flatMap((z, i) => (rectOverlapArea(inRoom, z) > 0.005 ? [doorIds[i >> 1]] : [])))];
              if (whole ? !atA || !atB : lifted.some((id) => !ownDoors(room.id).has(id))) continue;

              // What the room is left with: the better of the space beside the recess and the space behind it.
              const extent = ctx.bounds;
              const cut = rectOf({ ...taken, near: edge.line });
              const beside = Math.max(s - edge.from, edge.to - end);
              const across = Math.abs(back - edge.line);
              const along = horizontal ? extent.maxX - extent.minX : extent.maxY - extent.minY;
              const rule = ROOM_RULES[room.type];
              const width = Math.max(Math.min(beside, across), through ? 0 : Math.min(along, spare - half * 2));
              const area = ctx.rect ? minus(extent, cut) : ctx.area - (cut.maxX - cut.minX) * (cut.maxY - cut.minY);
              if (!whole && (width < rule.minWidth || area < rule.minArea)) continue;
              const lit = ctx.windows.filter((w) => rectOverlapArea(w.rect, extent) > 0.01);
              const dark = lit.filter((w) => rectOverlapArea(w.rect, cut) > 0.01).length;
              if (!whole && dark && dark === lit.length) continue;

              // New walls stand half their thickness clear of the stairs; at the ends of the room its own walls serve.
              const [a, b] = [atA ? endA! : s - half, atB ? endB! : end + half];
              const farWall = through ? wallBehind(geometry, horizontal, back, out, s, end) : taken.far + out * half;
              if (farWall === null) continue;
              const start = horizontal ? axis.start.x : axis.start.y;
              const [p, q] = [Math.abs(a - start), Math.abs(b - start)].sort((x, y) => x - y);
              const moved = rectOf({ from: a - half, to: b + half, near: hallFace, far: farWall + out * half });
              const pieces = Object.values(level.furniture).reduce((sum, f) => sum + (rectOverlapArea(furnitureRect(f), moved) > 0.005 ? (FIXED.has(f.kind) ? 2.5 : 0.3) : 0), 0);
              const top = { x: (arrival.minX + arrival.maxX) / 2, y: (arrival.minY + arrival.maxY) / 2 };
              const staircase = { ...stairs, foot: { x: roundToPrecision(move[0]), y: roundToPrecision(move[1]) } };
              found.push({
                spot: {
                  staircase,
                  plan: stairPlan({ ...staircase, id: "", toLevelId: "" }, risers),
                  roomId: hall.id,
                  cost:
                    cost +
                    tread.cost +
                    (whole ? 0 : (cut.maxX - cut.minX) * (cut.maxY - cut.minY) * 0.3 + pieces + lifted.length * REHUNG) +
                    (atA || atB ? 0 : 2.5) +
                    dark * 0.6 +
                    (straightOn && hallCtx.doorZones.some((z) => rectOverlapArea(z, departure) > 0.05) ? 0.4 : 0) +
                    Math.hypot(top.x - middle.x, top.y - middle.y) * 0.25 +
                    (form.shape === "straight" ? 0 : 0.3),
                },
                command: { type: "recessWall", levelId: level.id, wallId: wall.wallId, from: roundToPrecision(p), to: roundToPrecision(q), line: roundToPrecision(farWall), idPrefix: `${prefix}r` },
                giver: room.id,
                moved,
                whole,
                lifted,
                alike: `${wall.wallId}:${room.id}:${form.shape}:${form.turn ?? ""}:${rotation}`,
                at: s,
              });
            }
          }
        }
      }
    }
  }

  found.sort((x, y) => x.spot.cost - y.spot.cost || x.alike.localeCompare(y.alike) || x.at - y.at);
  const recesses: StairSpot[] = [];
  const kept = new Map<string, number[]>();
  for (const { spot, giver, moved, whole, command, lifted, alike, at } of found) {
    if (recesses.length >= MAX_RECESSES) break;
    const same = kept.get(alike) ?? [];
    if (same.length >= MAX_ALIKE || same.some((s) => Math.abs(s - at) < 0.9)) continue;
    const made = build(doc, from, spot, giver, whole, command, lifted, prefix);
    if (!made) continue;
    kept.set(alike, [...same, at]);
    recesses.push({ ...spot, altered: { document: made.document, giver, ...(whole ? { gone: true as const } : {}), cleared: [{ roomId: giver, rects: [moved, ...made.zones] }] } });
  }
  return recesses;
}

/** The house with a recess made and the doors in its way moved, or null when it can't be done without cutting a room off. */
function build(doc: PlanDocument, floor: number, { roomId: hallId, plan }: Pick<StairSpot, "roomId" | "plan">, roomId: Id, whole: boolean, command: PlanCommand, lifted: readonly Id[], prefix: string): { document: PlanDocument; zones: Rect[] } | null {
  const before = doc.levels[floor];
  let next = doc;
  for (const step of [...lifted.map((openingId): PlanCommand => ({ type: "deleteOpening", openingId })), command]) {
    const result = applyCommand(next, step);
    if (!result.ok) return null;
    next = result.document;
  }
  let level = next.levels[floor];
  // No other room was lost, split or added on the way.
  if (Object.keys(before.rooms).filter((id) => !whole || id !== roomId).sort().join() !== Object.keys(level.rooms).sort().join()) return null;
  const zones: Rect[] = [];
  if (!whole && lifted.length && !roomConnections(level, roomId).some((c) => c.kind === "door" && c.target.kind === "room" && c.target.roomId === hallId)) {
    const hung = hangDoor(next, floor, hallId, roomId, `${prefix}door`, [...plan.footprint, plan.departure]);
    if (!hung) return null;
    next = hung.document;
    level = next.levels[floor];
    zones.push(hung.roomZone);
  }
  const was = reached(before, hallId);
  const now = reached(level, hallId);
  return [...was].every((id) => now.has(id) || (whole && id === roomId)) ? { document: next, zones } : null;
}

