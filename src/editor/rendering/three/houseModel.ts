import { roomAtPoint } from "@/domain/design/analysis";
import { itemRoomStyles } from "@/domain/interior/itemStyles";
import type { InteriorStyle } from "@/domain/project/schema";
import { deriveLevelGeometry, deriveRoomRegions, roomFaceIndices } from "@/domain/geometry/derive";
import { analyzeEnvelope } from "@/domain/geometry/envelope";
import { outlineEdges, reflexVertices, SIDE_NORMAL, slabPartition } from "@/domain/geometry/outline";
import type { PolygonWithHoles, Ring } from "@/domain/geometry/polygons";
import type { Rect } from "@/domain/geometry/vector";
import { pointAtParam, type WallAxis } from "@/domain/geometry/walls";
import type { FloorMaterial, Furniture, Id, Level, Point2, RoomType, RoomPaint, WallColour, WallFinish, WindowStyle } from "@/domain/plan/types";
import { elementGeometry } from "./exteriorElements";
import type { Site } from "@/domain/project/site";
import { buildGarden, type Garden } from "../scene/garden";
import { furnitureBoxes, type FurnitureTone } from "./furnitureModel";
import { ridgeAxis, rearSideOf } from "@/domain/exterior/facing";
import { pitchedRoof, pitchRadians, roofTop, type RoofForm, type RoofPiece } from "./roofModel";
import { areaLabel, lengthText } from "@/components/units";

/**
 * The house as plain 3D data, derived from a plan level: wall pieces around
 * every door and window, glass, door leaves, floors, roof and site. World
 * metres with the plan's x and y and z up. No WebGL here, so it can be
 * tested; the three.js adapter turns it into meshes.
 */

/** An upright box: `length` along `angle` (radians, plan CCW from +x), `depth` across it, `height` up from `z0`. */
export interface Box {
  kind:
    | "wall"
    | "lintel"
    | "sill"
    | "frame"
    | "door"
    | "glass"
    | "roof"
    | "parapet"
    | "furniture"
    | "slab"
    | "stair"
    | "balustrade"
    /** Porch floors. */
    | "deck"
    /** Posts and beams, in the frames' colour. */
    | "trim"
    /** Chimney stacks and dormer walls: faced all round, in `finish` or the house's. */
    | "cladding"
    | "pot"
    /** Window shutters, in the front door's colour. */
    | "shutter";
  center: Point2;
  z0: number;
  length: number;
  depth: number;
  height: number;
  angle: number;
  wallId?: Id;
  /** For external wall pieces: the outward unit normal in plan, so the outside face can take the exterior finish. */
  outward?: Point2;
  /** For wall pieces with a painted room on a side: the paint on the +z and −z faces. */
  paint?: [RoomPaint | undefined, RoomPaint | undefined];
  /** For furniture: what it's made of, and which piece it belongs to. */
  tone?: FurnitureTone;
  furnitureId?: Id;
  /** For the pieces of a porch, chimney or dormer: which one. */
  elementId?: Id;
  /** For a door's or window's glass, frame, leaf and shutters: which one. */
  openingId?: Id;
  /** For furniture in a room with its own interior style: that style. */
  style?: InteriorStyle;
  /** For outside wall pieces and cladding with a facing of their own: that facing, in place of the house's. */
  finish?: { exterior: WallFinish; colour?: WallColour };
  /**
   * For wall pieces at a junction: whether the end at the start (−x in the
   * box) and at the end (+x) is buried in the wall it meets. Those end faces
   * lie in the same plane as the other wall's faces, so they're left undrawn
   * rather than flicker against them at the corner.
   */
  buried?: [boolean, boolean];
}

export interface FloorPiece {
  roomId: Id;
  name: string;
  type: RoomType;
  material: FloorMaterial | null;
  /** The clear floor: usually one polygon, more if walls pinch the room apart. */
  polygons: PolygonWithHoles[];
  label: Point2;
  area: number;
  bounds: Rect;
  /** Height of the floor, for upper floors of a house of several (absent at ground level). */
  z?: number;
  levelId?: Id;
}

export interface DimensionLabel {
  text: string;
  at: Point2;
  z: number;
  /** Room labels carry the area under the name. */
  kind?: "dimension" | "room";
  detail?: string;
}

export interface HouseModel {
  boxes: Box[];
  floors: FloorPiece[];
  /** Bounding box of the outline's outside faces, or null if the plan has none. */
  outside: Rect | null;
  /** The outline's outside faces, or null. */
  outline: Ring | null;
  /** Rectangles tiling the outline's outside faces: the roof slabs, and the ceilings under them. */
  slabs: Rect[];
  /** Height of the tallest wall as built (before cutaway). */
  wallHeight: number;
  labels: DimensionLabel[];
  /** The garden round the house, when the landscape is on. */
  site: Garden | null;
  /** For a house of several floors: each floor's ceiling, at its height (absent otherwise: ceilings sit under `slabs` at `wallHeight`). */
  ceilings?: Array<{ rect: Rect; z: number }>;
  /** Each piece of furniture, for drawing from its 3D model where there is one; its boxes above are the fallback. */
  furniture?: FurniturePlacement[];
  /** A pitched roof, in pieces (a flat roof is boxes). */
  roofs?: RoofPiece[];
  /** The small roofs of gabled porches and dormers, drawn on their own. */
  elementRoofs?: RoofPiece[];
  /** The walls on the outside of the house, so doors in them can take the front door colour. */
  externalWallIds?: ReadonlySet<Id>;
  /** The highest point of the house, roof included. */
  top?: number;
}

export interface FurniturePlacement {
  item: Furniture;
  /** The floor it stands on, m. */
  z: number;
  /** The style of the room it stands in, when the room has its own. */
  style?: InteriorStyle;
  /** In a cutaway, nothing rises more than this above its floor. */
  cap: number;
}

export interface HouseModelOptions {
  /** Cut every wall down to this height to see in ("dollhouse"). */
  cutaway: boolean;
  roof: boolean;
  dimensions: boolean;
  landscape: boolean;
  furniture: boolean;
  /** Name and area floating over each room. */
  roomLabels?: boolean;
  /** The plot the garden fills, when the project has one. */
  site?: Site;
  /** Flat (with a parapet) when absent. */
  roofForm?: RoofForm;
  /** Pitch of a hipped or gabled roof, degrees; 35 when absent. */
  roofPitch?: number;
  /** Which way a gabled roof's ends face; the longer way when absent. */
  gableFacing?: "front" | "sides";
  /** Leave porches, chimneys and dormers off: the building model adds them once the whole roof is known. */
  skipElements?: boolean;
}

export const CUTAWAY_HEIGHT = 1.2;
const FRAME = 0.05;
const GLASS = 0.02;
export const ROOF_SLAB = 0.25;
const PARAPET = 0.3;
export const PARAPET_THICKNESS = 0.15;
const DOOR_OPEN = Math.PI / 6;
/**
 * Sills and lintels reach this far into the wall either side, so no hairline
 * crack opens where their faces meet the wall's and the reveal shows through.
 */
const LAP = 0.002;

const cache = new WeakMap<Level, Map<string, HouseModel>>();

export function buildHouseModel(level: Level, options: HouseModelOptions): HouseModel {
  const key = JSON.stringify(options);
  const cached = cache.get(level)?.get(key);
  if (cached) return cached;
  const model = build(level, options);
  if (!cache.has(level)) cache.set(level, new Map());
  cache.get(level)!.set(key, model);
  return model;
}

function build(level: Level, options: HouseModelOptions): HouseModel {
  const geometry = deriveLevelGeometry(level);
  const env = analyzeEnvelope(level);
  const outside = env.ok ? env.info.outsideRect : null;
  const boxes: Box[] = [];
  let wallHeight = level.defaultWallHeight;

  for (const axis of geometry.axes.values()) {
    wallHeight = Math.max(wallHeight, axis.wall.height);
    wallPieces(level, axis, options, boxes);
  }

  // Floors: the clear region of every room.
  const regions = deriveRoomRegions(level);
  const faceOf = roomFaceIndices(level);
  const floors: FloorPiece[] = [];
  for (const room of Object.values(level.rooms)) {
    const region = regions[faceOf.get(room.id) ?? -1];
    if (!region) continue;
    const points = region.clear.flatMap((p) => p.outer);
    if (!points.length) continue;
    floors.push({
      roomId: room.id,
      name: room.name,
      type: room.type,
      material: room.floorMaterial ?? null,
      polygons: region.clear,
      label: region.labelPoint,
      area: region.clearArea,
      bounds: {
        minX: Math.min(...points.map((p) => p.x)),
        minY: Math.min(...points.map((p) => p.y)),
        maxX: Math.max(...points.map((p) => p.x)),
        maxY: Math.max(...points.map((p) => p.y)),
      },
    });
  }

  const furniture: FurniturePlacement[] = [];
  if (options.furniture) {
    const cap = options.cutaway ? CUTAWAY_HEIGHT : Infinity;
    const ownStyles = itemRoomStyles(level);
    for (const item of Object.values(level.furniture)) {
      const style = ownStyles.get(item.id);
      boxes.push(...furnitureBoxes(item, cap).map((b) => (style ? { ...b, style } : b)));
      furniture.push({ item, z: 0, cap, ...(style ? { style } : {}) });
    }
  }

  // A pitched roof, or a flat one with a parapet, sitting on the walls.
  const outline = env.ok ? env.info.outsideRing : null;
  const slabs = outline ? slabPartition(outline) : [];
  let roofs: RoofPiece[] | undefined;
  if (options.roof && outside && outline && !options.cutaway && (options.roofForm === "hipped" || options.roofForm === "gabled")) {
    const ridge = options.gableFacing ? ridgeAxis(options.gableFacing, rearSideOf(level)) : undefined;
    roofs = pitchedRoof(options.roofForm, outline, wallHeight, options.roofPitch === undefined ? undefined : pitchRadians(options.roofPitch), ridge);
  } else if (options.roof && outside && outline && !options.cutaway) {
    if (env.ok && env.info.isRectangle) {
      const cx = (outside.minX + outside.maxX) / 2;
      const cy = (outside.minY + outside.maxY) / 2;
      const w = outside.maxX - outside.minX;
      const d = outside.maxY - outside.minY;
      boxes.push({ kind: "roof", center: { x: cx, y: cy }, z0: wallHeight, length: w, depth: d, height: ROOF_SLAB, angle: 0 });
      const t = PARAPET_THICKNESS;
      const top = wallHeight + ROOF_SLAB;
      boxes.push(
        { kind: "parapet", center: { x: cx, y: outside.maxY - t / 2 }, z0: top, length: w, depth: t, height: PARAPET, angle: 0 },
        { kind: "parapet", center: { x: cx, y: outside.minY + t / 2 }, z0: top, length: w, depth: t, height: PARAPET, angle: 0 },
        { kind: "parapet", center: { x: outside.minX + t / 2, y: cy }, z0: top, length: d - 2 * t, depth: t, height: PARAPET, angle: Math.PI / 2 },
        { kind: "parapet", center: { x: outside.maxX - t / 2, y: cy }, z0: top, length: d - 2 * t, depth: t, height: PARAPET, angle: Math.PI / 2 },
      );
    } else {
      for (const r of slabs) {
        boxes.push({
          kind: "roof",
          center: { x: (r.minX + r.maxX) / 2, y: (r.minY + r.maxY) / 2 },
          z0: wallHeight,
          length: r.maxX - r.minX,
          depth: r.maxY - r.minY,
          height: ROOF_SLAB,
          angle: 0,
        });
      }
      boxes.push(...parapets(outline, wallHeight + ROOF_SLAB));
    }
  }

  const labels: DimensionLabel[] = [];
  if (options.dimensions && env.ok && outside) {
    const z = (options.cutaway ? CUTAWAY_HEIGHT : wallHeight) + 0.4;
    labels.push(
      { text: lengthText(env.info.width, 3), at: { x: (outside.minX + outside.maxX) / 2, y: outside.maxY + 0.6 }, z },
      { text: lengthText(env.info.depth, 3), at: { x: outside.minX - 0.6, y: (outside.minY + outside.maxY) / 2 }, z },
    );
  }

  if (options.roomLabels) {
    const z = (options.cutaway ? CUTAWAY_HEIGHT : wallHeight) + 0.15;
    for (const floor of floors) {
      if (floor.type === "hall" || floor.area < 2.5) continue;
      labels.push({ kind: "room", text: floor.name, detail: areaLabel(floor.area, 1), at: floor.label, z });
    }
  }

  let top = roofs ? roofTop(roofs) : wallHeight + (options.roof && !options.cutaway ? ROOF_SLAB + PARAPET : 0);
  let elementRoofs: RoofPiece[] | undefined;
  if (!options.cutaway && !options.skipElements) {
    const flatTop = options.roof && !roofs ? wallHeight + ROOF_SLAB + PARAPET : null;
    const extra = elementGeometry(level, { z: 0, roofs: roofs ?? [], flatTop, wallsTop: wallHeight });
    boxes.push(...extra.boxes);
    if (extra.roofs.length) elementRoofs = extra.roofs;
    top = Math.max(top, elementsTop(extra.boxes, extra.roofs));
  }
  const externalWallIds = new Set([...geometry.axes.values()].filter((a) => a.wall.role === "external").map((a) => a.wall.id));
  return { boxes, floors, outside, outline, slabs, wallHeight, labels, externalWallIds, site: options.landscape && outside ? buildGarden(level, options.site) : null, furniture, ...(roofs ? { roofs } : {}), ...(elementRoofs ? { elementRoofs } : {}), top };
}

/** The highest point of a set of element boxes and roofs. */
export function elementsTop(boxes: readonly Box[], roofs: readonly RoofPiece[]): number {
  return Math.max(0, ...boxes.map((b) => b.z0 + b.height), roofs.length ? roofTop(roofs) : 0);
}

/**
 * A parapet just inside every outside face. Horizontal runs take the outward
 * corners and reach across the inward ones; vertical runs stop short of the
 * outward corners, so the strips meet without overlapping or leaving gaps.
 */
export function parapets(outline: Ring, z0: number): Box[] {
  const t = PARAPET_THICKNESS;
  const n = outline.length;
  const reflex = new Set(reflexVertices(outline));
  return outlineEdges(outline).map((e) => {
    const forward = e.horizontal ? e.end.x > e.start.x : e.end.y > e.start.y;
    const loReflex = reflex.has(forward ? e.index : (e.index + 1) % n);
    const hiReflex = reflex.has(forward ? (e.index + 1) % n : e.index);
    const lo = e.horizontal ? e.min - (loReflex ? t : 0) : e.min + (loReflex ? 0 : t);
    const hi = e.horizontal ? e.max + (hiReflex ? t : 0) : e.max - (hiReflex ? 0 : t);
    const inward = SIDE_NORMAL[e.facing];
    const across = e.line - (e.horizontal ? inward.y : inward.x) * (t / 2);
    const mid = (lo + hi) / 2;
    return {
      kind: "parapet",
      center: e.horizontal ? { x: mid, y: across } : { x: across, y: mid },
      z0,
      length: hi - lo,
      depth: t,
      height: PARAPET,
      angle: e.horizontal ? 0 : Math.PI / 2,
    };
  });
}

/** Solid wall between openings, sills and lintels around them, and the glass and doors in them. */
function wallPieces(level: Level, axis: WallAxis, options: HouseModelOptions, out: Box[]) {
  const wall = axis.wall;
  const full = wall.height;
  const height = options.cutaway ? Math.min(full, CUTAWAY_HEIGHT) : full;
  const angle = Math.atan2(axis.dir.y, axis.dir.x);
  const t = wall.thickness;
  const external = wall.role === "external";
  const env = external ? analyzeEnvelope(level) : null;
  // External walls run counterclockwise, so the outside is to the right of the axis.
  const outward = external && env?.ok ? { x: -axis.normal.x, y: -axis.normal.y } : undefined;
  const painted = Object.values(level.rooms).some((r) => r.wallColour);
  const finish = outward && wall.finish ? { exterior: wall.finish, ...(wall.finishColour ? { colour: wall.finishColour } : {}) } : undefined;
  // The room on each side of a wall piece decides its paint; the +z face looks along (dir.y, −dir.x), against the axis normal.
  const paintOf = (at: Point2): Box["paint"] => {
    if (!painted) return undefined;
    const reach = t / 2 + 0.1;
    const side = (k: number) => {
      const id = roomAtPoint(level, { x: at.x + axis.normal.x * k * reach, y: at.y + axis.normal.y * k * reach });
      return id ? level.rooms[id]?.wallColour : undefined;
    };
    const [front, back] = [side(-1), side(1)];
    return front || back ? [front, back] : undefined;
  };
  // An end is buried where another wall, at least as thick and as tall, meets this one at that vertex.
  const buriedAt = (vertexId: Id) =>
    Object.values(level.walls).some((w) => w.id !== wall.id && (w.startVertexId === vertexId || w.endVertexId === vertexId) && w.thickness >= t - 1e-6 && w.height >= full - 1e-6);
  const ends: [boolean, boolean] = [buriedAt(wall.startVertexId), buriedAt(wall.endVertexId)];
  const piece = (kind: Box["kind"], s0: number, s1: number, z0: number, z1: number, depth = t, offset = 0, openingId?: Id) => {
    if (s1 - s0 < 1e-4 || z1 - z0 < 1e-4) return;
    const buried: [boolean, boolean] = [ends[0] && s0 <= -t / 2 + 1e-6 && depth === t, ends[1] && s1 >= axis.length + t / 2 - 1e-6 && depth === t];
    const mid = pointAtParam(axis, (s0 + s1) / 2);
    const paint = kind === "wall" || kind === "lintel" || kind === "sill" ? paintOf(mid) : undefined;
    out.push({
      kind,
      center: { x: mid.x + axis.normal.x * offset, y: mid.y + axis.normal.y * offset },
      z0,
      length: s1 - s0,
      depth,
      height: z1 - z0,
      angle,
      wallId: wall.id,
      ...(outward && (kind === "wall" || kind === "lintel" || kind === "sill") ? { outward, ...(finish ? { finish } : {}) } : {}),
      ...(paint ? { paint } : {}),
      ...(buried[0] || buried[1] ? { buried } : {}),
      ...(openingId ? { openingId } : {}),
    });
  };

  const openings = Object.values(level.openings)
    .filter((o) => o.wallId === wall.id)
    .sort((a, b) => a.offset - b.offset);
  // Runs extend half a thickness past each end so corners and junctions close up.
  let cursor = -t / 2;
  for (const o of openings) {
    const s0 = Math.max(o.offset, 0);
    const s1 = Math.min(o.offset + o.width, axis.length);
    piece("wall", cursor, s0, 0, height);
    cursor = Math.max(cursor, s1);
    const bottom = o.kind === "window" ? o.sillHeight : 0;
    const top = Math.min(bottom + o.height, full);
    if (o.kind === "window") {
      piece("sill", s0 - LAP, s1 + LAP, 0, Math.min(bottom, height));
      if (bottom < height) {
        const paneTop = Math.min(top, height);
        piece("glass", s0 + FRAME, s1 - FRAME, bottom + FRAME, paneTop - (paneTop === top ? FRAME : 0), GLASS, 0, o.id);
        piece("frame", s0, s1, bottom, bottom + FRAME, t * 0.6, 0, o.id);
        if (paneTop === top) piece("frame", s0, s1, top - FRAME, top, t * 0.6, 0, o.id);
        piece("frame", s0, s0 + FRAME, bottom, paneTop, t * 0.6, 0, o.id);
        piece("frame", s1 - FRAME, s1, bottom, paneTop, t * 0.6, 0, o.id);
        for (const bar of glazingBars(o.style ?? "casement", s0 + FRAME, s1 - FRAME, bottom + FRAME, top - FRAME)) {
          if (bar.z0 >= paneTop) continue;
          piece("frame", bar.s0, bar.s1, bar.z0, Math.min(bar.z1, paneTop), bar.depth * t, 0, o.id);
        }
        if (o.shutters && outward && top <= height + 1e-9) {
          const w = Math.min(o.width / 2, 0.8);
          const d = -(t / 2 + 0.03);
          piece("shutter", s0 - 0.06 - w, s0 - 0.06, bottom, top, 0.04, d, o.id);
          piece("shutter", s1 + 0.06, s1 + 0.06 + w, bottom, top, 0.04, d, o.id);
        }
      }
    } else {
      // The door leaf, a little open, hinged at its jamb and swinging to its side.
      const hingeAtStart = o.hinge !== "end";
      const hinge = pointAtParam(axis, hingeAtStart ? s0 : s1);
      const side = o.swingSide === "right" ? -1 : 1;
      const along = hingeAtStart ? 1 : -1;
      const toward = { x: axis.dir.x * along, y: axis.dir.y * along };
      const n = { x: axis.normal.x * side, y: axis.normal.y * side };
      const d = { x: toward.x * Math.cos(DOOR_OPEN) + n.x * Math.sin(DOOR_OPEN), y: toward.y * Math.cos(DOOR_OPEN) + n.y * Math.sin(DOOR_OPEN) };
      const w = s1 - s0;
      const base = { x: hinge.x + n.x * (t / 2), y: hinge.y + n.y * (t / 2) };
      out.push({
        kind: "door",
        center: { x: base.x + (d.x * w) / 2, y: base.y + (d.y * w) / 2 },
        z0: 0,
        length: w,
        depth: 0.04,
        height: Math.min(o.height, height),
        angle: Math.atan2(d.y, d.x),
        wallId: wall.id,
        openingId: o.id,
      });
    }
    piece("lintel", s0 - LAP, s1 + LAP, top, height);
  }
  piece("wall", cursor, axis.length + t / 2, 0, height);
}

/** The bars dividing a window's glass, in the wall's frame: along it from `s0` to `s1`, up from `z0` to `z1`; `depth` is a share of the wall's thickness. */
export function glazingBars(style: WindowStyle, s0: number, s1: number, z0: number, z1: number): Array<{ s0: number; s1: number; z0: number; z1: number; depth: number }> {
  const width = s1 - s0;
  const height = z1 - z0;
  const mid = (s0 + s1) / 2;
  const upright = (s: number, w: number, depth = 0.5) => ({ s0: s - w / 2, s1: s + w / 2, z0, z1, depth });
  const across = (z: number, w: number, depth = 0.5) => ({ s0, s1, z0: z - w / 2, z1: z + w / 2, depth });
  if (style === "picture" || width <= 0 || height <= 0) return [];
  // A wide casement is two, side by side.
  if (style === "casement") return width > 1.5 ? [upright(mid, FRAME)] : [];
  if (style === "sash") return [across(z0 + height / 2, FRAME * 1.2, 0.6), ...(width > 0.7 ? [upright(mid, 0.03, 0.3)] : [])];
  // A slim steel grid of near-square panes.
  const cols = Math.max(2, Math.round(width / 0.4));
  const rows = Math.max(2, Math.round(height / 0.4));
  const bars = [];
  for (let i = 1; i < cols; i++) bars.push(upright(s0 + (width * i) / cols, 0.025, 0.3));
  for (let j = 1; j < rows; j++) bars.push(across(z0 + (height * j) / rows, 0.025, 0.3));
  return bars;
}
