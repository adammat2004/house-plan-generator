import { BAY } from "@/domain/exterior/catalog";
import { deriveLevelGeometry, deriveRoomRegions, deriveWallMassCut, openingHostInterval, roomFaceIndices } from "@/domain/geometry/derive";
import { analyzeEnvelope } from "@/domain/geometry/envelope";
import { areaText, feetInches } from "@/domain/geometry/units";
import { isImperial } from "@/components/units";
import { intersection, type MultiPolygon, type Ring } from "@/domain/geometry/polygons";
import type { Rect } from "@/domain/geometry/vector";
import { pointAtParam, type WallAxis } from "@/domain/geometry/walls";
import { roomAtPoint, roomBounds } from "@/domain/design/analysis";
import { furnitureRect, rectOverlapArea } from "@/domain/furniture/geometry";
import { byMount } from "@/domain/furniture/mounts";
import { furnitureIssues, type FurnitureProblem } from "@/domain/furniture/issues";
import type { ElementKind, FloorMaterial, Furniture, FurnitureKind, Id, Level, Opening, Point2, RoomType } from "@/domain/plan/types";
import { furnitureRug, furnitureSymbol, type SymbolPart } from "./furnitureSymbols";

/**
 * Pure derivation from a Level to drawable 2D primitives in world metres.
 * The Konva adapter maps these to the screen; nothing here is interactive.
 */
export interface RoomPrimitive {
  id: Id;
  name: string;
  type: RoomType;
  floorMaterial: FloorMaterial | null;
  targetArea: number | null;
  clear: MultiPolygon;
  areaLabel: string;
  clearArea: number;
  label: Point2;
  /** Clear-region bounds, used to decide whether a label fits on screen. */
  bounds: Rect;
  /** Pinned rooms show a pin beside their name. */
  pinned: boolean;
}

export interface OpeningPrimitive {
  id: Id;
  kind: Opening["kind"];
  wallId: Id;
  /** Region of wall removed by the opening. */
  cut: Ring;
  jambs: Array<[Point2, Point2]>;
  /** Door leaf (hinge → open tip) and swing arc. */
  leaf?: [Point2, Point2];
  arc?: Point2[];
  /** The door leaf as a thin panel, standing open. */
  panel?: Ring;
  /** Wide outside doors slide: two glazed panels in the wall instead of a leaf and a swing. */
  sliders?: Ring[];
  /** Window frame outline and glazing lines. */
  frame?: Ring;
  glazing?: Array<[Point2, Point2]>;
  /** A window's sill, just proud of the outside face. */
  sill?: Ring;
  /** The room whose floor shows in a doorway: the one the door opens into, else either side's. */
  floorRoomId?: Id | null;
}

/** Garden doors this wide or wider slide rather than swing. */
export const SLIDING_DOOR_WIDTH = 1.5;

export interface FurniturePrimitive {
  id: Id;
  kind: FurnitureKind;
  /** The piece itself, for drawing it from the asset library's picture of it. */
  item: Furniture;
  outline: Ring;
  parts: SymbolPart[];
  /** Why it doesn't stand clear, if it doesn't. */
  problem: FurnitureProblem | null;
}

export interface AxisPrimitive {
  wallId: Id;
  start: Point2;
  end: Point2;
  role: "external" | "internal";
  thickness: number;
  footprint: Ring;
}

export interface PlanScene {
  wallMass: MultiPolygon;
  rooms: RoomPrimitive[];
  openings: OpeningPrimitive[];
  furniture: FurniturePrimitive[];
  /** Rugs under the furniture that has them, kept inside their rooms. */
  rugs: MultiPolygon;
  axes: AxisPrimitive[];
  /** Bounding box of the outline's outside faces. */
  outsideRect: Rect | null;
  /** The outline's outside faces. */
  outsideRing: Ring | null;
  rearWallId: Id | null;
}

const sceneCache = new WeakMap<Level, PlanScene>();

export function buildPlanScene(level: Level): PlanScene {
  const cached = sceneCache.get(level);
  if (cached) return cached;
  const geometry = deriveLevelGeometry(level);
  const regions = deriveRoomRegions(level);
  const faceOfRoom = roomFaceIndices(level);
  const env = analyzeEnvelope(level);

  const rooms: RoomPrimitive[] = [];
  for (const room of Object.values(level.rooms)) {
    const region = regions[faceOfRoom.get(room.id) ?? -1];
    if (!region) continue;
    const points = region.clear.flatMap((p) => p.outer);
    const bounds = points.length ? boundsOf(points) : region.face.bounds;
    rooms.push({
      id: room.id,
      name: room.name,
      type: room.type,
      floorMaterial: room.floorMaterial ?? null,
      targetArea: room.targetArea ?? null,
      clear: region.clear,
      clearArea: region.clearArea,
      areaLabel: isImperial() ? areaText(region.clearArea, { imperial: true }) : `${(Math.round(region.clearArea * 100) / 100).toFixed(2)} m²`,
      label: region.labelPoint,
      bounds,
      pinned: room.locked === true,
    });
  }

  const openings: OpeningPrimitive[] = [];
  for (const opening of Object.values(level.openings)) {
    const axis = geometry.axes.get(opening.wallId);
    if (!axis) continue;
    // What's on each side of the opening: a room, or outside.
    const mid = opening.offset + opening.width / 2;
    const reach = axis.wall.thickness / 2 + 0.2;
    const roomOn = (side: 1 | -1) => roomAtPoint(level, offsetPoint(axis, mid, side * reach));
    const [left, right] = [roomOn(1), roomOn(-1)];
    const outside: 1 | -1 | 0 = axis.wall.role === "external" ? (left && !right ? -1 : right && !left ? 1 : 0) : 0;
    const swing = opening.kind === "door" && opening.swingSide === "right" ? right : left;
    openings.push(openingPrimitive(opening, axis, { outside, floorRoomId: swing ?? left ?? right ?? null }));
  }

  const problems = furnitureIssues(level);
  const furniture: FurniturePrimitive[] = Object.values(level.furniture).sort(byMount).map((item) => ({
    id: item.id,
    kind: item.kind,
    item,
    ...furnitureSymbol(item),
    problem: problems.get(item.id) ?? null,
  }));
  const rugs: MultiPolygon = [];
  // A room with a rug of its own doesn't have another drawn under it.
  const own = Object.values(level.furniture).filter((f) => f.kind === "rug").map(furnitureRect);
  for (const item of Object.values(level.furniture)) {
    const usual = furnitureRug(item);
    const ring = usual && own.some((r) => rectOverlapArea(r, { minX: Math.min(...usual.map((p) => p.x)), maxX: Math.max(...usual.map((p) => p.x)), minY: Math.min(...usual.map((p) => p.y)), maxY: Math.max(...usual.map((p) => p.y)) }) > 0.05) ? null : usual;
    const room = ring && rooms.find((r) => r.id === roomAtPoint(level, item.position));
    if (ring && room) for (const floor of room.clear) rugs.push(...intersection({ outer: ring, holes: [] }, floor));
  }

  const axes: AxisPrimitive[] = [];
  for (const axis of geometry.axes.values()) {
    const fp = geometry.footprints.get(axis.wallId);
    axes.push({
      wallId: axis.wallId,
      start: axis.start,
      end: axis.end,
      role: axis.wall.role,
      thickness: axis.wall.thickness,
      footprint: fp ? fp.polygon.outer : [],
    });
  }

  const scene: PlanScene = {
    wallMass: deriveWallMassCut(level),
    rooms,
    openings,
    furniture,
    rugs,
    axes,
    outsideRect: env.ok ? env.info.outsideRect : null,
    outsideRing: env.ok ? env.info.outsideRing : null,
    rearWallId: level.rearWallId,
  };
  sceneCache.set(level, scene);
  return scene;
}

function boundsOf(points: Point2[]): Rect {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  return { minX, minY, maxX, maxY };
}

const offsetPoint = (axis: WallAxis, s: number, side: number): Point2 => {
  const p = pointAtParam(axis, s);
  return { x: p.x + axis.normal.x * side, y: p.y + axis.normal.y * side };
};

/**
 * How an opening is drawn. `context` says which side of the wall is outside
 * (along the axis normal, against it, or neither) and which room's floor
 * shows in a doorway; drafts drawn while placing have none.
 */
export function openingPrimitive(
  opening: Pick<Opening, "id" | "kind" | "wallId" | "offset" | "width"> & Partial<Opening>,
  axis: WallAxis,
  context: { outside: 1 | -1 | 0; floorRoomId: Id | null } = { outside: 0, floorRoomId: null },
): OpeningPrimitive {
  const half = axis.wall.thickness / 2;
  const s0 = opening.offset;
  const s1 = opening.offset + opening.width;
  const cut: Ring = [offsetPoint(axis, s0, -half), offsetPoint(axis, s1, -half), offsetPoint(axis, s1, half), offsetPoint(axis, s0, half)];
  const jambs: Array<[Point2, Point2]> = [
    [offsetPoint(axis, s0, -half), offsetPoint(axis, s0, half)],
    [offsetPoint(axis, s1, -half), offsetPoint(axis, s1, half)],
  ];
  const base = { id: opening.id, kind: opening.kind, wallId: opening.wallId, cut, jambs, floorRoomId: context.floorRoomId };
  // An opening with no door: the gap in the wall says it all.
  if (opening.kind === "door" && (opening as { open?: boolean }).open) return base;
  if (opening.kind === "door" && (opening as { garage?: boolean }).garage) {
    // A garage door lifts: one panel across the opening.
    return { ...base, sliders: [[offsetPoint(axis, s0, -0.03), offsetPoint(axis, s1, -0.03), offsetPoint(axis, s1, 0.03), offsetPoint(axis, s0, 0.03)]] };
  }
  if (opening.kind === "door" && context.outside !== 0 && opening.width >= SLIDING_DOOR_WIDTH) {
    // Two panels, each a little over half the width, one either side of the wall's centre.
    const t = 0.035;
    const lap = 0.05;
    const midS = (s0 + s1) / 2;
    const panel = (from: number, to: number, side: number): Ring => [offsetPoint(axis, from, side), offsetPoint(axis, to, side), offsetPoint(axis, to, side + t), offsetPoint(axis, from, side + t)];
    return { ...base, sliders: [panel(s0, midS + lap, -t), panel(midS - lap, s1, 0)] };
  }
  if (opening.kind === "door") {
    const hingeAtStart = (opening as { hinge?: string }).hinge !== "end";
    const sign = (opening as { swingSide?: string }).swingSide === "right" ? -1 : 1;
    const sh = hingeAtStart ? s0 : s1;
    const sl = hingeAtStart ? s1 : s0;
    const hinge = offsetPoint(axis, sh, sign * half);
    const closed = offsetPoint(axis, sl, sign * half);
    const n = { x: axis.normal.x * sign, y: axis.normal.y * sign };
    const open = { x: hinge.x + n.x * opening.width, y: hinge.y + n.y * opening.width };
    const a0 = Math.atan2(open.y - hinge.y, open.x - hinge.x);
    const a1 = Math.atan2(closed.y - hinge.y, closed.x - hinge.x);
    let sweep = a1 - a0;
    while (sweep > Math.PI) sweep -= 2 * Math.PI;
    while (sweep < -Math.PI) sweep += 2 * Math.PI;
    const arc: Point2[] = [];
    const steps = 24;
    for (let i = 0; i <= steps; i++) {
      const a = a0 + (sweep * i) / steps;
      arc.push({ x: hinge.x + Math.cos(a) * opening.width, y: hinge.y + Math.sin(a) * opening.width });
    }
    // The leaf as a 40 mm panel, on the closing side of the line from the hinge.
    const t = 0.04;
    const toward = hingeAtStart ? 1 : -1;
    const d = { x: axis.dir.x * toward * t, y: axis.dir.y * toward * t };
    const panel: Ring = [hinge, open, { x: open.x + d.x, y: open.y + d.y }, { x: hinge.x + d.x, y: hinge.y + d.y }];
    return { ...base, leaf: [hinge, open], arc, panel };
  }
  const g = half * 0.3;
  // A sill 40 mm proud of the outside face, a little wider than the window.
  const out = context.outside;
  if (out && (opening as { bay?: boolean }).bay) {
    // A bay: its shape on the ground, glazed round its three sides.
    const a = Math.min(BAY.angled, opening.width * 0.22);
    const shape = (inset: number): Ring => [
      offsetPoint(axis, s0 - 0.05 + inset, out * half),
      offsetPoint(axis, s0 - 0.05 + a + inset, out * (half + BAY.depth - inset)),
      offsetPoint(axis, s1 + 0.05 - a - inset, out * (half + BAY.depth - inset)),
      offsetPoint(axis, s1 + 0.05 - inset, out * half),
    ];
    const sides = (r: Ring): Array<[Point2, Point2]> => [[r[0], r[1]], [r[1], r[2]], [r[2], r[3]]];
    return { ...base, frame: cut, glazing: [...sides(shape(0)), ...sides(shape(0.08))], sill: shape(0) };
  }
  const sill: Ring | undefined = out
    ? [offsetPoint(axis, s0 - 0.04, out * half), offsetPoint(axis, s1 + 0.04, out * half), offsetPoint(axis, s1 + 0.04, out * (half + 0.04)), offsetPoint(axis, s0 - 0.04, out * (half + 0.04))]
    : undefined;
  return {
    ...base,
    frame: cut,
    glazing: [
      [offsetPoint(axis, s0, -g), offsetPoint(axis, s1, -g)],
      [offsetPoint(axis, s0, g), offsetPoint(axis, s1, g)],
    ],
    ...(sill ? { sill } : {}),
  };
}

export const formatMm = (metres: number) => (isImperial() ? feetInches(metres) : `${Math.round(metres * 1000)} mm`);

/** A dimension's text: metres to `digits` places, or feet and inches. */
const formatM = (metres: number, digits: number) => (isImperial() ? feetInches(metres) : `${metres.toFixed(digits)} m`);

/** Dimension line in world coordinates with a screen-space offset. */
export interface DimensionPrimitive {
  key: string;
  a: Point2;
  b: Point2;
  /** Offset in CSS pixels along the left normal of a → b (in world orientation). */
  offsetPx: number;
  text: string;
  tone: "overall" | "selection";
}

/** One outside face of the house, measured on a pill just outside it. */
export interface FacePill {
  key: string;
  /** The face, running counterclockwise round the house, so outside is to its right. */
  a: Point2;
  b: Point2;
  text: string;
}

/**
 * A size on every outside face, as the plan shows them on screen: "8.50 m"
 * on a pill beside each face. Exports keep the architect's overall lines
 * (buildDimensions) instead.
 */
export function buildFacePills(level: Level): FacePill[] {
  const env = analyzeEnvelope(level);
  if (!env.ok) return [];
  return env.info.edges.map((edge) => ({ key: `face-${edge.wallId}`, a: edge.outside.start, b: edge.outside.end, text: formatM(edge.outside.length, 2) }));
}

export function buildDimensions(level: Level, selection: { kind: string; id: Id } | null): DimensionPrimitive[] {
  const dims: DimensionPrimitive[] = [];
  const env = analyzeEnvelope(level);
  if (env.ok) {
    const r = env.info.outsideRect;
    // a → b runs east along the north face; its left side (positive offset) is outside the house.
    dims.push({
      key: "overall-width",
      a: { x: r.minX, y: r.maxY },
      b: { x: r.maxX, y: r.maxY },
      offsetPx: 44,
      text: formatM(env.info.width, 3),
      tone: "overall",
    });
    // a → b runs south along the west face; its right side (negative offset) is outside.
    dims.push({
      key: "overall-depth",
      a: { x: r.minX, y: r.maxY },
      b: { x: r.minX, y: r.minY },
      offsetPx: -44,
      text: formatM(env.info.depth, 3),
      tone: "overall",
    });
    if (!env.info.isRectangle) {
      // Each outside face of an L, U or other shape, just outside it (the ring runs
      // counterclockwise, so outside is to the right). Faces the overall lines already measure are left out.
      for (const edge of env.info.edges) {
        const { start: a, end: b, length } = edge.outside;
        const onWidth = edge.facing === "north" && Math.abs(a.y - r.maxY) < 1e-6 && Math.abs(length - env.info.width) < 1e-6;
        const onDepth = edge.facing === "west" && Math.abs(a.x - r.minX) < 1e-6 && Math.abs(length - env.info.depth) < 1e-6;
        if (onWidth || onDepth) continue;
        dims.push({ key: `outline-${edge.wallId}`, a, b, offsetPx: -20, text: formatM(length, 3), tone: "overall" });
      }
    }
  }
  if (!selection) return dims;
  const geometry = deriveLevelGeometry(level);
  if (selection.kind === "room") {
    // Clear width along the north face and clear depth down the east face, just inside the room.
    const b = roomBounds(level, selection.id);
    if (b) {
      dims.push({ key: "room-width", a: { x: b.minX, y: b.maxY }, b: { x: b.maxX, y: b.maxY }, offsetPx: -16, text: formatM(b.maxX - b.minX, 3), tone: "selection" });
      dims.push({ key: "room-depth", a: { x: b.maxX, y: b.maxY }, b: { x: b.maxX, y: b.minY }, offsetPx: -16, text: formatM(b.maxY - b.minY, 3), tone: "selection" });
    }
  } else if (selection.kind === "wall") {
    const axis = geometry.axes.get(selection.id);
    if (axis) {
      dims.push({
        key: "wall-length",
        a: axis.start,
        b: axis.end,
        offsetPx: 20,
        text: formatM(axis.length, 3),
        tone: "selection",
      });
    }
  } else if (selection.kind === "furniture") {
    const item = level.furniture[selection.id];
    if (item) {
      const r = furnitureRect(item);
      dims.push({ key: "furniture-width", a: { x: r.minX, y: r.maxY }, b: { x: r.maxX, y: r.maxY }, offsetPx: 14, text: formatMm(r.maxX - r.minX), tone: "selection" });
      dims.push({ key: "furniture-depth", a: { x: r.maxX, y: r.maxY }, b: { x: r.maxX, y: r.minY }, offsetPx: 14, text: formatMm(r.maxY - r.minY), tone: "selection" });
      // Gaps to the room's walls either side, so pieces can be placed to the millimetre.
      const roomId = roomAtPoint(level, item.position);
      const room = roomId ? roomBounds(level, roomId) : null;
      if (room) {
        const midX = (r.minX + r.maxX) / 2;
        const midY = (r.minY + r.maxY) / 2;
        const gaps: Array<[string, Point2, Point2, number]> = [
          ["west", { x: room.minX, y: midY }, { x: r.minX, y: midY }, r.minX - room.minX],
          ["east", { x: r.maxX, y: midY }, { x: room.maxX, y: midY }, room.maxX - r.maxX],
          ["south", { x: midX, y: room.minY }, { x: midX, y: r.minY }, r.minY - room.minY],
          ["north", { x: midX, y: r.maxY }, { x: midX, y: room.maxY }, room.maxY - r.maxY],
        ];
        for (const [side, a, b, gap] of gaps) {
          if (gap > 0.005) dims.push({ key: `furniture-gap-${side}`, a, b, offsetPx: 0, text: formatMm(gap), tone: "selection" });
        }
      }
    }
  } else if (selection.kind === "opening") {
    const opening = level.openings[selection.id];
    const axis = opening && geometry.axes.get(opening.wallId);
    if (opening && axis) {
      const s0 = opening.offset;
      const s1 = opening.offset + opening.width;
      dims.push({ key: "opening-width", a: pointAtParam(axis, s0), b: pointAtParam(axis, s1), offsetPx: 20, text: formatMm(opening.width), tone: "selection" });
      // Clearances to the corners or junctions either side, chained on the same line.
      const [lo, hi] = openingHostInterval(geometry, opening) ?? [0, axis.length];
      if (s0 - lo > 0.005) {
        dims.push({ key: "opening-gap-start", a: pointAtParam(axis, lo), b: pointAtParam(axis, s0), offsetPx: 20, text: formatMm(s0 - lo), tone: "selection" });
      }
      if (hi - s1 > 0.005) {
        dims.push({ key: "opening-gap-end", a: pointAtParam(axis, s1), b: pointAtParam(axis, hi), offsetPx: 20, text: formatMm(hi - s1), tone: "selection" });
      }
    }
  }
  return dims;
}

export interface ElementOutline {
  id: Id;
  kind: ElementKind;
  ring: Ring;
}

/**
 * Porches, chimneys and dormers on the plan: a porch's and a chimney's
 * footprint outside the wall, and a dormer's inside it, where it stands in
 * the roof above.
 */
export function elementOutlines(level: Level): ElementOutline[] {
  const elements = Object.values(level.elements ?? {});
  if (!elements.length) return [];
  const axes = deriveLevelGeometry(level).axes;
  const out: ElementOutline[] = [];
  for (const e of elements) {
    const axis = axes.get(e.wallId);
    if (!axis) continue;
    const n = { x: -axis.normal.x, y: -axis.normal.y };
    const half = axis.wall.thickness / 2;
    const [d0, d1] = e.kind === "dormer" ? [-1.4, -0.3] : e.kind === "solar" || e.kind === "rooflight" ? [-0.55 - e.depth * 0.8, -0.55] : [0, e.depth];
    const at = (s: number, d: number) => ({ x: axis.start.x + axis.dir.x * s + n.x * (half + d), y: axis.start.y + axis.dir.y * s + n.y * (half + d) });
    out.push({ id: e.id, kind: e.kind, ring: [at(e.offset, d0), at(e.offset + e.width, d0), at(e.offset + e.width, d1), at(e.offset, d1)] });
  }
  return out;
}
