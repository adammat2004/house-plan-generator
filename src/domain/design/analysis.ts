import type { HouseBrief } from "../brief/schema";
import type { PlanCommand } from "../commands/types";
import { deriveLevelGeometry, deriveRoomRegions, roomFaceIndices, type RoomRegion } from "../geometry/derive";
import { analyzeEnvelope } from "../geometry/envelope";
import { findFaceIndexContaining } from "../geometry/faces";
import type { Rect } from "../geometry/vector";
import { pointAtParam, runsAlongX } from "../geometry/walls";
import type { Id, Level, PlanDocument, Point2, RoomType } from "../plan/types";

/**
 * Read-only facts about a plan for presenting and comparing designs: which
 * walls bound a room, what its doors lead to, and a whole-plan summary.
 * Nothing here changes a plan.
 */

export type Side = "north" | "south" | "east" | "west";

/** Outward unit vector of each side of a room. */
export const SIDE_NORMAL: Record<Side, Point2> = { north: { x: 0, y: 1 }, south: { x: 0, y: -1 }, east: { x: 1, y: 0 }, west: { x: -1, y: 0 } };

const TOL = 0.02;
const MIN_OVERLAP = 0.05;
/** The same for a face at an angle, whose corners are kept to a millimetre. */
const OBLIQUE_TOL = 0.02;

export function roomRegion(level: Level, roomId: Id): RoomRegion | null {
  return deriveRoomRegions(level)[roomFaceIndices(level).get(roomId) ?? -1] ?? null;
}

/** Clear (wall face to wall face) bounds of a room. */
export function roomBounds(level: Level, roomId: Id): Rect | null {
  const points = roomRegion(level, roomId)?.clear.flatMap((p) => p.outer) ?? [];
  if (!points.length) return null;
  return {
    minX: Math.min(...points.map((p) => p.x)),
    minY: Math.min(...points.map((p) => p.y)),
    maxX: Math.max(...points.map((p) => p.x)),
    maxY: Math.max(...points.map((p) => p.y)),
  };
}

export function roomAtPoint(level: Level, p: Point2): Id | null {
  const face = findFaceIndexContaining(deriveLevelGeometry(level).faces, p);
  if (face < 0) return null;
  for (const [roomId, index] of roomFaceIndices(level)) if (index === face) return roomId;
  return null;
}

export interface RoomWall {
  wallId: Id;
  side: Side;
  external: boolean;
  /** The stretch of the side this wall covers, along x (north/south) or y (east/west). */
  from: number;
  to: number;
}

/**
 * Walls whose faces bound a room, with the side of the room each is on.
 * Follows the room's outline, so L-shaped rooms (a bedroom around its
 * ensuite) report their inner walls too.
 */
export function roomWalls(level: Level, roomId: Id): RoomWall[] {
  const region = roomRegion(level, roomId);
  if (!region) return [];
  const axes = [...deriveLevelGeometry(level).axes.values()];
  const found = new Map<string, RoomWall>();
  const add = (wall: RoomWall) => {
    const key = `${wall.wallId}:${wall.side}`;
    const seen = found.get(key);
    found.set(key, seen ? { ...seen, from: Math.min(seen.from, wall.from), to: Math.max(seen.to, wall.to) } : wall);
  };
  for (const ring of region.clear.flatMap((p) => [p.outer, ...p.holes])) {
    ring.forEach((p, i) => {
      const q = ring[(i + 1) % ring.length];
      const horizontal = Math.abs(p.y - q.y) < 1e-6;
      const vertical = Math.abs(p.x - q.x) < 1e-6;
      if (!horizontal && !vertical) {
        // A face at an angle: the wall it's parallel to, half its thickness away.
        const length = Math.hypot(q.x - p.x, q.y - p.y);
        for (const axis of axes) {
          if (axis.orientation !== "oblique" || length < MIN_OVERLAP) continue;
          const half = axis.wall.thickness / 2;
          const across = (r: Point2) => (r.x - axis.start.x) * axis.normal.x + (r.y - axis.start.y) * axis.normal.y;
          if (Math.abs(Math.abs(across(p)) - half) > OBLIQUE_TOL || Math.abs(across(p) - across(q)) > OBLIQUE_TOL) continue;
          const alongX = runsAlongX(axis);
          const [a, b] = alongX ? [p.x, q.x] : [p.y, q.y];
          const from = Math.max(axis.min, Math.min(a, b));
          const to = Math.min(axis.max, Math.max(a, b));
          if (to - from < MIN_OVERLAP) continue;
          // The room is on the side of the wall its face is on.
          const out = across(p) > 0 ? -1 : 1;
          const side: Side = alongX ? (axis.normal.y * out > 0 ? "north" : "south") : axis.normal.x * out > 0 ? "east" : "west";
          add({ wallId: axis.wallId, side, external: axis.wall.role === "external", from, to });
        }
        return;
      }
      const at = horizontal ? p.y : p.x;
      const lo = horizontal ? Math.min(p.x, q.x) : Math.min(p.y, q.y);
      const hi = horizontal ? Math.max(p.x, q.x) : Math.max(p.y, q.y);
      for (const axis of axes) {
        if (axis.orientation !== (horizontal ? "horizontal" : "vertical")) continue;
        const from = Math.max(axis.min, lo);
        const to = Math.min(axis.max, hi);
        if (to - from < MIN_OVERLAP) continue;
        const half = axis.wall.thickness / 2;
        const external = axis.wall.role === "external";
        if (Math.abs(axis.line - half - at) < TOL) add({ wallId: axis.wallId, side: horizontal ? "north" : "east", external, from, to });
        else if (Math.abs(axis.line + half - at) < TOL) add({ wallId: axis.wallId, side: horizontal ? "south" : "west", external, from, to });
      }
    });
  }
  return [...found.values()];
}

/**
 * The outline walls on the garden side: every external wall facing the same
 * way as the rear wall. A rectangle has one; an L or U can have several.
 */
export function gardenWallIds(level: Level): ReadonlySet<Id> {
  if (!level.rearWallId) return new Set();
  const env = analyzeEnvelope(level);
  const side = env.ok ? env.info.sideOfWall[level.rearWallId] : undefined;
  return new Set(env.ok && side ? env.info.wallsFacing[side] : [level.rearWallId]);
}

/** Whether the room has a face on the rear (garden) side. */
export function touchesRear(level: Level, roomId: Id): boolean {
  const garden = gardenWallIds(level);
  return garden.size > 0 && roomWalls(level, roomId).some((w) => garden.has(w.wallId));
}

/** The room on the far side of a room's wall at a point along it, if any. */
export function neighbourAcross(level: Level, wall: RoomWall, at: number): Id | null {
  const axis = deriveLevelGeometry(level).axes.get(wall.wallId);
  if (!axis) return null;
  const n = SIDE_NORMAL[wall.side];
  const reach = axis.wall.thickness / 2 + 0.05;
  const p = axis.orientation === "horizontal" ? { x: at, y: axis.line + n.y * reach } : { x: axis.line + n.x * reach, y: at };
  return roomAtPoint(level, p);
}

export type ConnectionTarget = { kind: "room"; roomId: Id; name: string } | { kind: "garden" } | { kind: "outside" };

export interface RoomConnection {
  openingId: Id;
  kind: "door" | "window";
  side: Side;
  width: number;
  target: ConnectionTarget;
  /** A garage door: a way in for a car, not the way into the house. */
  garage?: true;
}

/** Doors and windows in a room's walls, and what each leads to. */
export function roomConnections(level: Level, roomId: Id): RoomConnection[] {
  const geometry = deriveLevelGeometry(level);
  const connections: RoomConnection[] = [];
  const garden = gardenWallIds(level);
  for (const wall of roomWalls(level, roomId)) {
    const axis = geometry.axes.get(wall.wallId);
    if (!axis) continue;
    const alongX = runsAlongX(axis);
    const along = (p: Point2) => (alongX ? p.x : p.y);
    for (const opening of Object.values(level.openings)) {
      if (opening.wallId !== wall.wallId) continue;
      const a = along(pointAtParam(axis, opening.offset));
      const b = along(pointAtParam(axis, opening.offset + opening.width));
      const [lo, hi] = [Math.min(a, b), Math.max(a, b)];
      if (Math.min(hi, wall.to) - Math.max(lo, wall.from) < MIN_OVERLAP) continue;
      let target: ConnectionTarget;
      if (wall.external) target = garden.has(wall.wallId) ? { kind: "garden" } : { kind: "outside" };
      else {
        const other = neighbourAcross(level, wall, (lo + hi) / 2);
        if (!other) continue;
        target = { kind: "room", roomId: other, name: level.rooms[other]?.name ?? "another room" };
      }
      connections.push({ openingId: opening.id, kind: opening.kind, side: wall.side, width: opening.width, target, ...(opening.kind === "door" && opening.garage ? { garage: true as const } : {}) });
    }
  }
  return connections;
}

// ── Whole-plan assessment ────────────────────────────────────────────────

export const PLAN_FEATURES = [
  "open_plan",
  "kitchen_diner",
  "separate_living",
  "kitchen_faces_garden",
  "garden_access",
  "natural_light",
  "utility_room",
  "home_office",
  "ensuite",
  "dining_room",
  "garage",
] as const;

export type PlanFeature = (typeof PLAN_FEATURES)[number];

export const PLAN_FEATURE_LABEL: Record<PlanFeature, string> = {
  open_plan: "Open-plan living",
  kitchen_diner: "Kitchen-diner",
  separate_living: "Separate living room",
  kitchen_faces_garden: "Kitchen facing garden",
  garden_access: "Garden access",
  natural_light: "Lots of natural light",
  utility_room: "Utility room",
  home_office: "Home office",
  ensuite: "Ensuite",
  dining_room: "Dining room",
  garage: "Garage",
};

const DAY: ReadonlySet<RoomType> = new Set(["living", "kitchen", "kitchen_dining", "dining", "office"]);
const BED: ReadonlySet<RoomType> = new Set(["bedroom", "primary_bedroom"]);
const BATH: ReadonlySet<RoomType> = new Set(["bathroom", "ensuite", "wc"]);
const KITCHEN: ReadonlySet<RoomType> = new Set(["kitchen", "kitchen_dining"]);

/** Window area per m² of floor at or above which a plan counts as well lit. */
export const LIGHT_RATIO = 0.18;

export interface AssessedRoom {
  id: Id;
  name: string;
  type: RoomType;
  area: number;
}

export interface PlanAssessment {
  /** Floors, when the house has more than one. */
  storeys?: number;
  /** Clear floor area of all rooms above ground, m²; {@link houseArea} has the basement's too. */
  totalArea: number;
  /** What's under the ground, when there's a basement: kept apart, as it has no bearing on light or how the house is judged. */
  basement?: { area: number; rooms: AssessedRoom[] };
  /** Living, kitchen, dining and office floor area, m². */
  dayArea: number;
  bedrooms: number;
  bathrooms: number;
  /** Largest first. */
  rooms: AssessedRoom[];
  /** Window area per m² of floor. */
  glazingRatio: number;
  /** Outside width × depth, m. */
  outside: { width: number; depth: number } | null;
  features: PlanFeature[];
}

const assessCache = new WeakMap<Level, PlanAssessment>();

/** One floor's rooms, light and features. */
export function assessPlan(level: Level): PlanAssessment {
  const cached = assessCache.get(level);
  if (cached) return cached;
  const result = assessLevels([level]);
  assessCache.set(level, result);
  return result;
}

const houseCache = new WeakMap<PlanDocument, PlanAssessment>();

/** Every room's floor area, the basement's included, m². */
export const houseArea = (a: PlanAssessment): number => a.totalArea + (a.basement?.area ?? 0);

/** The whole house, every floor together; for one floor, exactly `assessPlan`. */
export function assessHouse(doc: PlanDocument): PlanAssessment {
  if (doc.levels.length === 1 && !doc.basement) return assessPlan(doc.levels[0]);
  const cached = houseCache.get(doc);
  if (cached) return cached;
  const below = doc.basement && assessPlan(doc.basement);
  const result = {
    ...(doc.levels.length > 1 ? { storeys: doc.levels.length } : {}),
    ...assessLevels(doc.levels),
    ...(below ? { basement: { area: below.totalArea, rooms: below.rooms } } : {}),
  };
  houseCache.set(doc, result);
  return result;
}

function assessLevels(levels: readonly Level[]): PlanAssessment {
  const ground = levels[0];
  const rooms: AssessedRoom[] = [];
  const levelOfRoom = new Map<Id, Level>();
  for (const level of levels) {
    const regions = deriveRoomRegions(level);
    const faceOf = roomFaceIndices(level);
    for (const room of Object.values(level.rooms)) {
      const region = regions[faceOf.get(room.id) ?? -1];
      if (!region) continue;
      rooms.push({ id: room.id, name: room.name, type: room.type, area: region.clearArea });
      levelOfRoom.set(room.id, level);
    }
  }
  rooms.sort((a, b) => b.area - a.area);
  const sum = (filter: (r: AssessedRoom) => boolean) => rooms.filter(filter).reduce((acc, r) => acc + r.area, 0);
  const totalArea = sum(() => true);
  const has = (type: RoomType) => rooms.some((r) => r.type === type);
  const glazing = levels.flatMap((l) => Object.values(l.openings)).reduce((acc, o) => acc + (o.kind === "window" ? o.width * o.height : 0), 0);
  const glazingRatio = totalArea > 0 ? glazing / totalArea : 0;
  const garden = gardenWallIds(ground);
  const rearDoor = Object.values(ground.openings).some((o) => o.kind === "door" && garden.has(o.wallId));
  const env = analyzeEnvelope(ground);

  const features: PlanFeature[] = [];
  if (has("kitchen_dining") && !has("living")) features.push("open_plan");
  if (has("kitchen_dining") && has("living")) features.push("kitchen_diner");
  if (has("living") && (has("kitchen") || has("kitchen_dining"))) features.push("separate_living");
  if (rooms.some((r) => KITCHEN.has(r.type) && touchesRear(levelOfRoom.get(r.id)!, r.id))) features.push("kitchen_faces_garden");
  if (rearDoor) features.push("garden_access");
  if (glazingRatio >= LIGHT_RATIO) features.push("natural_light");
  if (has("utility")) features.push("utility_room");
  if (has("office")) features.push("home_office");
  if (has("ensuite")) features.push("ensuite");
  if (has("dining")) features.push("dining_room");
  if (has("garage")) features.push("garage");

  const result: PlanAssessment = {
    totalArea,
    dayArea: sum((r) => DAY.has(r.type)),
    bedrooms: rooms.filter((r) => BED.has(r.type)).length,
    bathrooms: rooms.filter((r) => BATH.has(r.type)).length,
    rooms,
    glazingRatio,
    outside: env.ok ? { width: env.info.width, depth: env.info.depth } : null,
    features,
  };
  return result;
}

/**
 * How well a plan answers the brief; higher is better. Used to recommend one
 * concept among several, so only the ordering matters.
 */
export function briefFit(a: PlanAssessment, brief: HouseBrief): number {
  let score = 0;
  score -= 2 * Math.abs(a.bedrooms - brief.bedrooms);
  score -= 1.5 * Math.abs(a.bathrooms - brief.bathrooms);
  const present: Record<string, boolean> = {
    kitchen: a.rooms.some((r) => KITCHEN.has(r.type)),
    living: a.rooms.some((r) => r.type === "living" || (r.type === "kitchen_dining" && /living/i.test(r.name))),
    dining: a.rooms.some((r) => r.type === "dining" || r.type === "kitchen_dining"),
    office: a.features.includes("home_office"),
    utility: a.features.includes("utility_room"),
    garage: a.features.includes("garage"),
  };
  for (const space of brief.requiredSpaces) if (!present[space]) score -= 1;
  const prefers = new Set(brief.preferences);
  if (prefers.has("open_plan")) score += a.features.includes("open_plan") ? 1 : -0.5;
  if (prefers.has("separate_living_room")) score += a.features.includes("separate_living") ? 1 : -0.5;
  if (prefers.has("kitchen_faces_garden")) score += a.features.includes("kitchen_faces_garden") ? 1.5 : -1;
  if (prefers.has("maximize_natural_light")) score += a.glazingRatio * 5;
  // Prefer plans that spend their area on rooms rather than hallway.
  const hall = a.rooms.filter((r) => r.type === "hall").reduce((acc, r) => acc + r.area, 0);
  if (a.totalArea > 0) score -= (hall / a.totalArea) * 4;
  score += (a.dayArea / Math.max(a.totalArea, 1)) * 2;
  return score;
}

/**
 * The command that sets a room's clear width (east–west) or depth
 * (north–south) by moving one of its internal walls; the room on the other
 * side gives or takes the difference. A message when no wall can move.
 */
export function roomResizeCommand(level: Level, roomId: Id, dimension: "width" | "depth", size: number): PlanCommand | string | null {
  const b = roomBounds(level, roomId);
  if (!b) return "That room isn't on this plan.";
  const current = dimension === "width" ? b.maxX - b.minX : b.maxY - b.minY;
  const span = dimension === "width" ? b.maxY - b.minY : b.maxX - b.minX;
  const delta = size - current;
  if (Math.abs(delta) < 0.0005) return null;
  const sides: Side[] = dimension === "width" ? ["east", "west"] : ["north", "south"];
  const walls = roomWalls(level, roomId).filter((w) => !w.external && sides.includes(w.side));
  // A wall along the whole side moves the side; a partial one would make a notch.
  const wall = walls.find((w) => w.to - w.from >= span - 0.05);
  if (!wall) {
    return walls.length
      ? `No single wall runs along the ${sides.join(" or ")} side of this room. Drag its walls in Structure instead.`
      : `The ${sides.join(" and ")} sides are outside walls. Change the house size in Structure.`;
  }
  const outward = wall.side === "east" || wall.side === "north" ? 1 : -1;
  return { type: "moveWall", wallId: wall.wallId, delta: Math.round(outward * delta * 1e6) / 1e6 };
}

/** A grip in the middle of one side of a room, which moves the one wall that side is. */
export interface RoomEdgeHandle {
  side: Side;
  wallId: Id;
  /** Outside walls move a side of the house; inside walls give or take space from the room next door. */
  external: boolean;
  /** The middle of the room's side, on the wall's face. */
  point: Point2;
}

/**
 * The room's sides that a single wall runs the whole length of: each can be
 * dragged to make the room bigger or smaller (as the inspector's width and
 * depth do). A side made of several walls has no grip; dragging one of
 * those walls still works.
 */
export function roomEdgeHandles(level: Level, roomId: Id): RoomEdgeHandle[] {
  const b = roomBounds(level, roomId);
  if (!b) return [];
  const handles: RoomEdgeHandle[] = [];
  for (const side of ["north", "east", "south", "west"] as const) {
    const vertical = side === "east" || side === "west";
    const span = vertical ? b.maxY - b.minY : b.maxX - b.minX;
    const walls = roomWalls(level, roomId).filter((w) => w.side === side && w.to - w.from >= span - 0.05);
    if (walls.length !== 1) continue;
    const point = vertical ? { x: side === "east" ? b.maxX : b.minX, y: (b.minY + b.maxY) / 2 } : { x: (b.minX + b.maxX) / 2, y: side === "north" ? b.maxY : b.minY };
    handles.push({ side, wallId: walls[0].wallId, external: walls[0].external, point });
  }
  return handles;
}

// ── Room comparisons ─────────────────────────────────────────────────────

export interface RoomFacts {
  name: string;
  area: number;
  /** Clear width (east–west) and depth (north–south) of the room's bounds, m. */
  width: number;
  depth: number;
  doors: number;
  windows: number;
  /** Total window width, m. */
  glazing: number;
  /** Widest door straight to the garden, m (0 if none). */
  gardenDoor: number;
}

export function roomFacts(level: Level, roomId: Id): RoomFacts | null {
  const region = roomRegion(level, roomId);
  const b = roomBounds(level, roomId);
  if (!region || !b) return null;
  const connections = roomConnections(level, roomId);
  const windows = connections.filter((c) => c.kind === "window");
  return {
    name: level.rooms[roomId]?.name ?? "Room",
    area: region.clearArea,
    width: b.maxX - b.minX,
    depth: b.maxY - b.minY,
    doors: connections.filter((c) => c.kind === "door").length,
    windows: windows.length,
    glazing: windows.reduce((sum, w) => sum + w.width, 0),
    gardenDoor: Math.max(0, ...connections.filter((c) => c.kind === "door" && c.target.kind === "garden").map((c) => c.width)),
  };
}

export interface ConnectionLine {
  kind: "door" | "garden" | "outside" | "window";
  text: string;
}

/** A room's doors (and what they lead to) and windows (grouped by the way they face), as short lines. */
export function connectionSummary(level: Level, roomId: Id): ConnectionLine[] {
  const all = roomConnections(level, roomId);
  const lines: ConnectionLine[] = all
    .filter((c) => c.kind === "door")
    .map((d) =>
      d.target.kind === "garden"
        ? { kind: "garden", text: `${d.width >= 1.5 ? "Garden doors" : "Door to the garden"} (${d.width.toFixed(1)} m)` }
        : d.target.kind === "outside"
          ? { kind: "outside", text: "Door to outside" }
          : { kind: "door", text: `Door to ${d.target.name.toLowerCase()}` },
    );
  const facing = new Map<Side, number>();
  for (const w of all) if (w.kind === "window") facing.set(w.side, (facing.get(w.side) ?? 0) + 1);
  for (const [side, n] of facing) lines.push({ kind: "window", text: `${n === 1 ? "Window" : `${n} windows`} facing ${side}` });
  return lines;
}

export interface RoomChange {
  kind: "area" | "size" | "garden" | "windows" | "doors" | "merged" | "neighbour";
  text: string;
}

const m2 = (v: number) => `${v.toFixed(1)} m²`;
const signed = (v: number) => `${v > 0 ? "+" : "−"}${Math.abs(v).toFixed(1)}`;

/**
 * What a change did to a room, in plain lines: its area and size, doors,
 * windows and garden access, and the rooms around it that gave or took space.
 * `afterRoomId` differs when the room was merged into another.
 */
export function compareRoom(before: Level, after: Level, roomId: Id, afterRoomId: Id = roomId): RoomChange[] {
  const a = roomFacts(before, roomId);
  const b = roomFacts(after, afterRoomId);
  if (!a || !b) return [];
  const changes: RoomChange[] = [];
  if (Math.abs(b.area - a.area) >= 0.1) changes.push({ kind: "area", text: `${m2(b.area)} (${signed(b.area - a.area)} m²)` });
  if (Math.abs(b.width - a.width) >= 0.05 || Math.abs(b.depth - a.depth) >= 0.05) changes.push({ kind: "size", text: `${b.width.toFixed(1)} × ${b.depth.toFixed(1)} m, was ${a.width.toFixed(1)} × ${a.depth.toFixed(1)} m` });
  if (b.gardenDoor > a.gardenDoor) changes.push({ kind: "garden", text: `${b.gardenDoor.toFixed(1)} m garden doors` });
  if (Math.abs(b.glazing - a.glazing) >= 0.05) {
    changes.push({ kind: "windows", text: b.glazing < 0.05 ? `No windows, was ${a.glazing.toFixed(1)} m` : `${b.glazing.toFixed(1)} m of windows, was ${a.glazing.toFixed(1)} m` });
  }
  if (b.doors !== a.doors && b.gardenDoor === a.gardenDoor) changes.push({ kind: "doors", text: `${b.doors} door${b.doors === 1 ? "" : "s"}, was ${a.doors}` });
  const gone = Object.keys(before.rooms).filter((id) => !after.rooms[id] && id !== roomId);
  for (const id of gone) changes.push({ kind: "merged", text: `Opened up to ${before.rooms[id].name.toLowerCase()}` });
  if (afterRoomId !== roomId && !gone.length) changes.push({ kind: "merged", text: `Now part of ${b.name.toLowerCase()}` });
  for (const id of Object.keys(before.rooms)) {
    if (id === roomId || id === afterRoomId || !after.rooms[id]) continue;
    const was = roomRegion(before, id)?.clearArea ?? 0;
    const now = roomRegion(after, id)?.clearArea ?? 0;
    if (Math.abs(now - was) >= 0.3) changes.push({ kind: "neighbour", text: `${after.rooms[id].name} ${m2(now)} (${signed(now - was)} m²)` });
  }
  return changes;
}

/** The rooms sharing an inside wall with a room, nearest first along its walls; never the room itself. */
export function neighbourRooms(level: Level, roomId: Id): Id[] {
  const out: Id[] = [];
  for (const wall of roomWalls(level, roomId)) {
    if (wall.external) continue;
    for (let at = wall.from + 0.25; at < wall.to; at += 0.5) {
      const other = neighbourAcross(level, wall, at);
      if (other && other !== roomId && !out.includes(other)) out.push(other);
    }
  }
  return out;
}
