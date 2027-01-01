import { DEFAULT_APPEARANCE, type Appearance } from "@/domain/project/schema";
import { trimsOf } from "../three/trims";
import { buildBays } from "../three/bayWindow";
import { GLAZED_DOOR } from "@/domain/exterior/catalog";
import { extensionParts, extensionStoreys, extensionTop } from "@/domain/exterior/extensions";
import { analyzeEnvelope, type EnvelopeSide } from "@/domain/geometry/envelope";
import { edgeNormal, SIDE_NORMAL } from "@/domain/geometry/outline";
import type { ElementKind as ElementKindName, Id, Level, PlanDocument, Point2, WallColour, WallFinish as ExteriorFinish, WindowStyle } from "@/domain/plan/types";
import { buildBuildingModel } from "../three/buildingModel";
import { groundsGeometry } from "../three/groundsModel";
import { groundsOf } from "@/domain/exterior/grounds";
import { balconyRects, elementGeometry } from "../three/exteriorElements";
import { windowBars, windowOutline, type Box } from "../three/houseModel";
import { PARAPET, ROOF_SLAB } from "../three/roofSections";
import { roofTriangles, type RoofForm, type RoofPiece } from "../three/roofModel";

/**
 * The house's four elevations as flat drawings: each outside wall facing
 * the viewer as a rectangle, its doors and windows, and the roof's
 * silhouette, all in metres along the face (u) and up from the ground (z).
 * Walls carry their own facing where they have one, windows their glazing
 * bars and shutters, and porches, chimneys and dormers come as pieces.
 * Pieces carry their distance from the viewer so a drawing can paint the
 * far ones first. No canvas here; the PDF draws them.
 */

export interface ElevationRect {
  u0: number;
  u1: number;
  z0: number;
  z1: number;
  /** Distance from the viewer: smaller is nearer. */
  depth: number;
}

/** A rectangle on the face without a depth of its own (it takes its opening's). */
export type FaceRect = Omit<ElevationRect, "depth">;

export interface ElevationWall extends ElevationRect {
  wallId: Id;
  /** The wall's own facing; absent means the house's. */
  finish?: ExteriorFinish;
  /** The colour of its own painted facing; absent means the finish's own. */
  colour?: WallColour;
}

export interface ElevationOpening extends ElevationRect {
  kind: "door" | "window";
  /** Windows only. */
  style?: WindowStyle;
  /** Glazing bars, by the window's style. */
  bars: FaceRect[];
  /** A pair of shutters either side, when it has them. */
  shutters: FaceRect[];
  /** A window that isn't square: its outline. */
  outline?: Array<{ u: number; z: number }>;
  /** A garage door: its sections are its bars. */
  garage?: boolean;
  /** Glass doors, onto a balcony or the garden. */
  glazed?: boolean;
}

/** What a piece of a porch, chimney or dormer is made of, which decides its fill. */
export type ElementPaint = "deck" | "trim" | "cladding" | "pot" | "glass" | "frame" | "roof" | "solar";

export interface ElementPiece extends ElevationRect {
  element: ElementKindName | "bay" | "garage";
  paint: ElementPaint;
  /** Cladding with its own facing (a chimney); absent means the house's. */
  finish?: ExteriorFinish;
  /** On a wall facing the viewer: drawn over the house's walls and roof (a dormer stands in front of its roof slope). */
  front: boolean;
}

export interface ElementRoof {
  element: ElementKindName | "bay" | "garage";
  points: Array<{ u: number; z: number }>;
  depth: number;
  front: boolean;
}

export interface Elevation {
  side: EnvelopeSide;
  title: string;
  walls: ElevationWall[];
  openings: ElevationOpening[];
  /** Roof silhouettes, as closed outlines in (u, z). */
  roofs: Array<{ points: Array<{ u: number; z: number }>; depth: number }>;
  /** Flat roofs and parapets, as bands. */
  bands: ElevationRect[];
  /** Porches, chimneys and dormers, as flat pieces and small roofs. */
  elements: ElementPiece[];
  elementRoofs: ElementRoof[];
  /** Overall extent along the face and up. */
  extent: { u0: number; u1: number; top: number };
}

/** How each side is seen: u runs left to right as the viewer sees it, depth away from them. */
const VIEW: Record<EnvelopeSide, { u: (p: Point2) => number; d: (p: Point2) => number }> = {
  south: { u: (p) => p.x, d: (p) => p.y },
  north: { u: (p) => -p.x, d: (p) => -p.y },
  west: { u: (p) => -p.y, d: (p) => p.x },
  east: { u: (p) => p.y, d: (p) => -p.x },
};

const OPPOSITE: Record<EnvelopeSide, EnvelopeSide> = { north: "south", south: "north", east: "west", west: "east" };

/** The four sides named for the house: the front faces the street, the rear the garden. */
function sideTitles(front: EnvelopeSide): Record<EnvelopeSide, string> {
  const left: Record<EnvelopeSide, EnvelopeSide> = { south: "west", north: "east", east: "south", west: "north" };
  return {
    [front]: "Front elevation",
    [OPPOSITE[front]]: "Rear elevation",
    [left[front]]: "Left side elevation",
    [OPPOSITE[left[front]]]: "Right side elevation",
  } as Record<EnvelopeSide, string>;
}

/** The silhouette of one roof piece seen along the view: its height at each u is its highest over the depth. */
function pieceProfile(piece: RoofPiece, side: EnvelopeSide): Array<{ u: number; z: number }> {
  const r = piece.rect;
  const view = VIEW[side];
  if (piece.ring) {
    // The outline of its faces: the highest point over each place across the view.
    const points = roofTriangles(piece).flat().map((p) => ({ u: view.u(p), z: p.z }));
    const us = [...new Set(points.map((p) => Math.round(p.u * 1e4) / 1e4))].sort((a, b) => a - b);
    const edges = roofTriangles(piece).flatMap((t) => t.map((p, i) => [p, t[(i + 1) % 3]] as const)).map(([p, q]) => [{ u: view.u(p), z: p.z }, { u: view.u(q), z: q.z }]);
    const over = (u: number) => Math.max(piece.z0, ...edges.flatMap(([p, q]) => (u < Math.min(p.u, q.u) - 1e-4 || u > Math.max(p.u, q.u) + 1e-4 ? [] : Math.abs(q.u - p.u) < 1e-6 ? [p.z, q.z] : [p.z + ((q.z - p.z) * (u - p.u)) / (q.u - p.u)])));
    return withoutStraights([{ u: us[0], z: piece.z0 }, ...us.map((u) => ({ u, z: over(u) })), { u: us[us.length - 1], z: piece.z0 }]);
  }
  // Which of the rect's sides run across the view (their distance varies with u) and which along it.
  const alongX = side === "south" || side === "north";
  const [uLoSide, uHiSide] = alongX ? (["minX", "maxX"] as const) : (["minY", "maxY"] as const);
  const [vLoSide, vHiSide] = alongX ? (["minY", "maxY"] as const) : (["minX", "maxX"] as const);
  const corners = [
    { x: r.minX, y: r.minY },
    { x: r.maxX, y: r.maxY },
  ];
  const us = corners.map(view.u);
  const u0 = Math.min(...us);
  const u1 = Math.max(...us);
  const lo = r[uLoSide];
  const hi = r[uHiSide];
  const vExtent = r[vHiSide] - r[vLoSide];
  const vEaves = (piece.eaves[vLoSide] ? 1 : 0) + (piece.eaves[vHiSide] ? 1 : 0);
  const vMax = Math.min(piece.cap ?? Infinity, vEaves === 2 ? vExtent / 2 : vEaves === 1 ? vExtent : Infinity);
  // Distance in from the u-sides that have eaves, at a world coordinate along the u axis.
  const dU = (w: number) => Math.min(piece.eaves[uLoSide] ? w - lo : Infinity, piece.eaves[uHiSide] ? hi - w : Infinity);
  const height = (w: number) => {
    const d = Math.min(dU(w), vMax);
    return piece.z0 + piece.skirt + piece.slope * (Number.isFinite(d) ? Math.max(0, d) : 0);
  };
  // Where the outline can bend: the ends, the middle (a peak), and where the slope meets the ridge height.
  const ws = [lo, hi, (lo + hi) / 2, lo + vMax, hi - vMax].filter((w) => Number.isFinite(w) && w >= lo && w <= hi).sort((a, b) => a - b);
  // World coordinate along the axis → u as the viewer sees it (north and west views run the other way).
  const flip = side === "north" || side === "west";
  const toU = (w: number) => (flip ? -w : w);
  const top = [...new Set(ws.map((w) => Math.round(w * 1e6) / 1e6))].map((w) => ({ u: toU(w), z: height(w) })).sort((a, b) => a.u - b.u);
  return withoutStraights([{ u: u0, z: piece.z0 }, ...top, { u: u1, z: piece.z0 }]);
}

/** An outline without the points that lie on a straight line between their neighbours. */
function withoutStraights(points: Array<{ u: number; z: number }>): Array<{ u: number; z: number }> {
  return points.filter((p, i) => {
    if (i === 0 || i === points.length - 1) return true;
    const a = points[i - 1];
    const b = points[i + 1];
    return Math.abs((p.u - a.u) * (b.z - a.z) - (p.z - a.z) * (b.u - a.u)) > 1e-9;
  });
}

/** The window frame's width, as in 3D. */
const FRAME = 0.06;

/** The element pieces an elevation shows, by what they're made of. Shutters are drawn from the windows. */
const PAINT: Partial<Record<Box["kind"], ElementPaint>> = { deck: "deck", trim: "trim", cladding: "cladding", pot: "pot", glass: "glass", frame: "frame", roof: "roof", balustrade: "frame", timber: "trim", pane: "glass", garage: "trim", solar: "solar", skylight: "glass" };

/** A box seen side on from one side: its extent along the face and up, and its nearest point. */
function project(box: Box, side: EnvelopeSide): ElevationRect {
  const view = VIEW[side];
  const c = Math.cos(box.angle);
  const s = Math.sin(box.angle);
  const hx = box.length / 2;
  const hy = box.depth / 2;
  const pts = [
    // The outer face, which a bay's angled sides make shorter.
    [-hx + (box.taper ?? 0), -hy],
    [hx - (box.taper ?? 0), -hy],
    [hx, hy],
    [-hx, hy],
  ].map(([x, y]) => ({ x: box.center.x + x * c - y * s, y: box.center.y + x * s + y * c }));
  const us = pts.map(view.u);
  if (box.tilt) {
    // Lying on a slope: as tall as it climbs.
    const [tall, middle] = [box.height * Math.cos(box.tilt) + box.depth * Math.sin(Math.abs(box.tilt)), box.z0 + box.height / 2];
    return { u0: Math.min(...us), u1: Math.max(...us), z0: middle - tall / 2, z1: middle + tall / 2, depth: Math.min(...pts.map(view.d)) };
  }
  return { u0: Math.min(...us), u1: Math.max(...us), z0: box.z0, z1: box.z0 + box.height, depth: Math.min(...pts.map(view.d)) };
}

const roofDepth = (piece: RoofPiece, side: EnvelopeSide) => Math.min(VIEW[side].d({ x: piece.rect.minX, y: piece.rect.minY }), VIEW[side].d({ x: piece.rect.maxX, y: piece.rect.maxY }));

interface MadeElement {
  kind: ElementKindName | "bay" | "garage";
  /** The side its wall faces. */
  facing: EnvelopeSide | undefined;
  /** For what stands apart from the house: its middle. */
  middle?: Point2;
  boxes: Box[];
  roofs: RoofPiece[];
}

/**
 * Every porch, chimney and dormer built as it is in 3D, against the same
 * roof, one at a time so each piece knows which element and wall it's from.
 */
function buildElements(plan: PlanDocument, model: ReturnType<typeof buildBuildingModel>, flat: boolean): MadeElement[] {
  const roofs = model.roofs ?? [];
  const flatTop = flat ? model.wallHeight + ROOF_SLAB + PARAPET : null;
  const out: MadeElement[] = [];
  for (const [i, level] of plan.levels.entries()) {
    const elements = Object.values(level.elements ?? {});
    if (!elements.length) continue;
    const balconies = balconyRects(plan.levels.slice(i + 1));
    const env = analyzeEnvelope(level);
    for (const element of elements) {
      const alone: Level = { ...level, elements: { [element.id]: element } };
      const made = elementGeometry(alone, { z: level.elevation, roofs, flatTop, wallsTop: model.wallHeight, balconies });
      if (!made.boxes.length && !made.roofs.length) continue;
      out.push({ kind: element.kind, facing: env.ok ? env.info.sideOfWall[element.wallId] : undefined, boxes: made.boxes, roofs: made.roofs });
    }
  }
  for (const bay of buildBays(plan)) {
    const env = analyzeEnvelope(plan.levels[bay.level]);
    out.push({ kind: "bay", facing: env.ok ? env.info.sideOfWall[bay.wallId] : undefined, boxes: bay.boxes, roofs: [] });
  }
  // A detached garage or garden room is seen from every side, in front of the house or behind it.
  for (const g of groundsOf(plan.levels[0])) {
    if (g.kind !== "garage" && g.kind !== "garden_room" && g.kind !== "carport") continue;
    const made = groundsGeometry({ ...plan.levels[0], grounds: { [g.id]: g } });
    out.push({ kind: "garage", facing: undefined, middle: g.position, boxes: made.boxes, roofs: made.roofs });
  }
  return out;
}

/** All four elevations of a house; empty when the ground floor has no closed outline. */
export function buildElevations(plan: PlanDocument, roofForm: RoofForm | undefined, roofPitch?: number, gableFacing?: "front" | "sides", more: Pick<Appearance, "roofProfile" | "eaves" | "trim"> = {}): Elevation[] {
  const ground = analyzeEnvelope(plan.levels[0]);
  if (!ground.ok) return [];
  const rear = (plan.levels[0].rearWallId && ground.info.sideOfWall[plan.levels[0].rearWallId]) || "north";
  const h = ground.info.outsideRect;
  const centre = { x: (h.minX + h.maxX) / 2, y: (h.minY + h.maxY) / 2 };
  const titles = sideTitles(OPPOSITE[rear]);
  const model = buildBuildingModel(plan, { cutaway: false, roof: true, dimensions: false, landscape: false, furniture: false, roofForm, roofPitch, ...(gableFacing ? { gableFacing } : {}), ...(more.roofProfile ? { roofProfile: more.roofProfile } : {}), ...(more.eaves ? { eaves: more.eaves } : {}) });
  const stone = more.trim === "classical" ? trimsOf(model, { ...DEFAULT_APPEARANCE, trim: "classical" }) : [];
  const madeElements = buildElements(plan, model, roofForm !== "hipped" && roofForm !== "gabled");
  const order: EnvelopeSide[] = [OPPOSITE[rear], rear, ...(["west", "east", "north", "south"] as const).filter((s) => s !== rear && s !== OPPOSITE[rear])];
  return order.map((side) => {
    const view = VIEW[side];
    const walls: ElevationWall[] = [];
    const openings: ElevationOpening[] = [];
    for (const level of plan.levels) {
      const env = analyzeEnvelope(level);
      if (!env.ok) continue;
      for (const edge of env.info.edges) {
        // A wall at an angle shows, narrower, on each side it faces at all.
        const turned = edgeNormal(edge.outside).x * SIDE_NORMAL[side].x + edgeNormal(edge.outside).y * SIDE_NORMAL[side].y;
        if (turned < 0.02) continue;
        const wall = level.walls[edge.wallId];
        const ua = view.u(edge.outside.start);
        const ub = view.u(edge.outside.end);
        const depth = (view.d(edge.outside.start) + view.d(edge.outside.end)) / 2;
        walls.push({
          wallId: edge.wallId,
          u0: Math.min(ua, ub),
          u1: Math.max(ua, ub),
          z0: level.elevation,
          z1: level.elevation + (wall?.height ?? level.defaultWallHeight),
          depth,
          ...(wall?.finish ? { finish: wall.finish, ...(wall.finishColour ? { colour: wall.finishColour } : {}) } : {}),
        });
        if (!wall) continue;
        const a = level.vertices[wall.startVertexId];
        const b = level.vertices[wall.endVertexId];
        if (!a || !b) continue;
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        if (len === 0) continue;
        const at = (t: number) => ({ x: a.x + ((b.x - a.x) * t) / len, y: a.y + ((b.y - a.y) * t) / len });
        for (const o of Object.values(level.openings)) {
          if (o.wallId !== wall.id) continue;
          const p = view.u(at(o.offset));
          const q = view.u(at(o.offset + o.width));
          const sill = o.kind === "window" ? o.sillHeight : 0;
          const rect = { u0: Math.min(p, q), u1: Math.max(p, q), z0: level.elevation + sill, z1: level.elevation + sill + o.height };
          if (o.kind === "door") {
            const seams = o.garage ? [1, 2, 3].map((k) => rect.z0 + (o.height * k) / 4) : [];
            const glazed = !o.garage && (level !== plan.levels[0] || o.width > GLAZED_DOOR);
            // Glass doors a metre or so each.
            const leaves = glazed && o.width > GLAZED_DOOR ? Math.max(2, Math.round(o.width / 0.95)) : 1;
            const uprights = Array.from({ length: leaves - 1 }, (_, k) => rect.u0 + (o.width * (k + 1)) / leaves);
            openings.push({ kind: "door", ...rect, depth: depth - 0.01, bars: [...seams.map((z) => ({ u0: rect.u0, u1: rect.u1, z0: z - 0.015, z1: z + 0.015 })), ...uprights.map((u) => ({ u0: u - 0.035, u1: u + 0.035, z0: rect.z0, z1: rect.z1 }))], shutters: [], ...(o.garage ? { garage: true } : {}), ...(glazed ? { glazed: true } : {}) });
            continue;
          }
          const style = o.style ?? "casement";
          // The same bars as in 3D, inside the frame; u runs the same way as s here or the other way, which a symmetric set of bars doesn't mind.
          const shape = o.bay ? undefined : o.shape;
          const bars = rect.u1 - rect.u0 < 4 * FRAME ? [] : windowBars(style, shape, rect.u0 + FRAME, rect.u1 - FRAME, rect.z0 + FRAME, rect.z1 - FRAME).map((b) => ({ u0: b.s0, u1: b.s1, z0: b.z0, z1: b.z1 }));
          const leaf = Math.min(o.width / 2, 0.8);
          const shutters = o.shutters && !o.bay ? [{ u0: rect.u0 - 0.06 - leaf, u1: rect.u0 - 0.06, z0: rect.z0, z1: rect.z1 }, { u0: rect.u1 + 0.06, u1: rect.u1 + 0.06 + leaf, z0: rect.z0, z1: rect.z1 }] : [];
          openings.push({ kind: "window", style, ...rect, depth: depth - 0.01, bars, shutters, ...(shape ? { outline: windowOutline(shape, rect.u0, rect.u1, rect.z0, rect.z1).map((p) => ({ u: p.s, z: p.z })) } : {}) });
        }
      }
    }
    // Above an extension lower than the house, the house's own wall shows behind it.
    for (const { extension } of extensionParts(plan.levels[0])) {
      const storeys = extensionStoreys(plan, extension.id);
      const x = storeys[storeys.length - 1];
      const level = plan.levels[storeys.length - 1];
      const host = level.walls[x.hostWallId];
      const top = extensionTop(plan, extension.id);
      if (x.facing !== side || host.height <= x.height + 1e-6) continue;
      const [p, q] = [view.u({ x: x.rect.minX, y: x.rect.minY }), view.u({ x: x.rect.maxX, y: x.rect.maxY })];
      const depth = view.d(side === "north" || side === "east" ? { x: x.rect.minX, y: x.rect.minY } : { x: x.rect.maxX, y: x.rect.maxY });
      walls.push({ wallId: host.id, u0: Math.min(p, q), u1: Math.max(p, q), z0: top, z1: level.elevation + host.height, depth, ...(host.finish ? { finish: host.finish, ...(host.finishColour ? { colour: host.finishColour } : {}) } : {}) });
    }
    // A wall carries on up past the floor slab to the wall standing on it, so there's no gap between storeys.
    for (const w of walls) {
      const above = walls.find((v) => v.z0 > w.z1 - 1e-6 && v.z0 - w.z1 < 1 && Math.abs(v.depth - w.depth) < 0.05 && v.u0 < w.u1 - 1e-6 && v.u1 > w.u0 + 1e-6);
      if (above) w.z1 = above.z0;
    }
    const roofs = (model.roofs ?? []).map((piece) => ({ points: pieceProfile(piece, side), depth: roofDepth(piece, side) }));
    // Flat roofs and their parapets: the slab and parapet boxes, seen side on.
    const bands: ElevationRect[] = [];
    for (const box of model.boxes) {
      if ((box.kind !== "roof" && box.kind !== "parapet") || box.openingId || box.groundId) continue;
      bands.push(project(box, side));
    }
    // Cornices, bands, corner stones and a balustrade, on the side they face.
    for (const t of stone) {
      const alongFace = Math.abs(view.u({ x: Math.cos(t.angle), y: Math.sin(t.angle) })) > 0.9;
      if (alongFace && view.d(t.center) < view.d(centre)) bands.push(project({ kind: "parapet", center: t.center, z0: t.z0, length: t.length, depth: t.depth, height: t.height, angle: t.angle }, side));
    }
    const elements: ElementPiece[] = [];
    const elementRoofs: ElementRoof[] = [];
    for (const made of madeElements) {
      // Apart from the house, it's in front from the side it's nearer to.
      const front = made.middle ? VIEW[side].d(made.middle) < VIEW[side].d(centre) : made.facing === side;
      for (const box of made.boxes) {
        const paint = PAINT[box.kind];
        if (!paint) continue;
        elements.push({ element: made.kind, paint, ...project(box, side), front, ...(box.finish ? { finish: box.finish.exterior } : {}) });
      }
      for (const piece of made.roofs) elementRoofs.push({ element: made.kind, points: pieceProfile(piece, side), depth: roofDepth(piece, side), front });
    }
    const allU = [...walls.flatMap((w) => [w.u0, w.u1]), ...roofs.flatMap((r) => r.points.map((p) => p.u)), ...bands.flatMap((b) => [b.u0, b.u1]), ...elements.flatMap((e) => [e.u0, e.u1]), ...elementRoofs.flatMap((r) => r.points.map((p) => p.u)), ...openings.flatMap((o) => o.shutters.flatMap((t) => [t.u0, t.u1]))];
    const allZ = [...walls.map((w) => w.z1), ...roofs.flatMap((r) => r.points.map((p) => p.z)), ...bands.map((b) => b.z1), ...elements.map((e) => e.z1), ...elementRoofs.flatMap((r) => r.points.map((p) => p.z))];
    return {
      side,
      title: titles[side],
      walls,
      openings,
      roofs,
      bands,
      elements,
      elementRoofs,
      extent: { u0: Math.min(...allU), u1: Math.max(...allU), top: Math.max(0, ...allZ) },
    };
  });
}
