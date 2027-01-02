import { bayBoxes } from "./bayWindow";
import { roomAtPoint } from "@/domain/design/analysis";
import { isSanitary } from "@/domain/interior/fittings";
import { itemRoomStyles } from "@/domain/interior/itemStyles";
import { deriveLevelGeometry, deriveRoomRegions, roomFaceIndices } from "@/domain/geometry/derive";
import { analyzeEnvelope } from "@/domain/geometry/envelope";
import { difference, rectToPolygon, type PolygonWithHoles, type Ring } from "@/domain/geometry/polygons";
import type { Rect } from "@/domain/geometry/vector";
import { pointAtParam, type WallAxis } from "@/domain/geometry/walls";
import { extensionParts, extensionWallIds, houseOutline, type ExtensionParts } from "@/domain/exterior/extensions";
import type { FloorMaterial, FloorTone, Furniture, GardenThing, Id, Level, Point2, RoomType, RoomFittings, RoomPaint, SectionRoofForm, WallColour, WallFinish, Window, WindowShape, WindowStyle } from "@/domain/plan/types";
import type { Eaves, InteriorStyle, RoofFinish, RoofProfile } from "@/domain/project/schema";
import { elementGeometry } from "./exteriorElements";
import type { Site } from "@/domain/project/site";
import { buildGarden, pavingOf, thingsOf, type Garden, type Paving } from "../scene/garden";
import { groundsGeometry } from "./groundsModel";
import { mountOf } from "@/domain/furniture/catalog";
import { footOf } from "../assets/manifest";
import { furnitureBoxes, type FurnitureTone } from "./furnitureModel";
import { basin, canSink, poolHole } from "./sunkenPool";
import { ridgeAxis, rearSideOf } from "@/domain/exterior/facing";
import { SHUTTER_GAP, shutterWidth } from "@/domain/exterior/windowShape";
import { pitchRadians, roofTop, type RoofForm, type RoofPiece } from "./roofModel";
import { platesOver, type Plate } from "./plates";
import { floorRoof, PARAPET, ROOF_SLAB, type RoofSection } from "./roofSections";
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
    /** One bar or rail of a balcony; and a whole rail round a stairwell, drawn with its uprights. */
    | "balustrade"
    | "stair_rail"
    /** Porch floors. */
    | "deck"
    /** Posts and beams, in the frames' colour. */
    /** A garage door's panels, and the shadowed lines between them. */
    | "garage"
    | "seam"
    | "trim"
    /** Chimney stacks and dormer walls: faced all round, in `finish` or the house's. */
    | "cladding"
    | "pot"
    /** A balcony's glass, clear from both sides, and its timber. */
    | "pane"
    | "timber"
    /** Solar panels, and a rooflight's glass. */
    | "solar"
    | "skylight"
    /** Window shutters, in the front door's colour. */
    | "shutter";
  center: Point2;
  z0: number;
  length: number;
  depth: number;
  height: number;
  angle: number;
  /** Tipped about its own length, radians: the back up and the front down, as on a roof slope. */
  tilt?: number;
  /** A round block, `length` across; its top is this share of that across. */
  round?: number;
  /**
   * For a window that isn't square: what this piece is of its outline, which
   * fills the box less `lap` at each end. The wall round it, the frame along
   * it, or the glass in it.
   */
  cut?: { shape: WindowShape; part: "around" | "ring" | "inside"; lap?: number };
  /** For a wall piece over or under a window that isn't square: no lintel or sill of its own to draw. */
  plain?: boolean;
  /** How much shorter each end is on the outer (+z) face, m: a bay window's angled sides. */
  taper?: number;
  wallId?: Id;
  /** For external wall pieces: the outward unit normal in plan, so the outside face can take the exterior finish. */
  outward?: Point2;
  /** For wall pieces with a painted room on a side: the paint on the +z and −z faces. */
  paint?: [RoomPaint | undefined, RoomPaint | undefined];
  /** For furniture: what it's made of, and which piece it belongs to. */
  tone?: FurnitureTone;
  /** For furniture with a colour of its own: the shade to draw this part in, and how matt it is where that differs. */
  colour?: string;
  roughness?: number;
  furnitureId?: Id;
  /** For the pieces of a porch, chimney or dormer: which one. */
  elementId?: Id;
  /** For the pieces of a detached garage: which one. */
  groundId?: Id;
  /** For a door upstairs: glass however narrow it is, as it opens onto a balcony. */
  glazed?: boolean;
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
  /** For the flat roof of a wing or extension with its own: which one, and its form and covering where that isn't the house's. */
  /** For the floor and flat roof of a house with walls at an angle: its plan, in place of the box round it that `center`, `length` and `depth` give. */
  shape?: PolygonWithHoles;
  section?: RoofSection;
  form?: SectionRoofForm;
  roofFinish?: RoofFinish;
}

export interface FloorPiece {
  roomId: Id;
  name: string;
  type: RoomType;
  material: FloorMaterial | null;
  tone?: FloorTone;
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
  /** Rectangles tiling the house's outline, extensions left off: the ceilings under its roof. */
  slabs: Rect[];
  /** Height of the house's tallest wall as built (before cutaway), extensions left out. */
  wallHeight: number;
  labels: DimensionLabel[];
  /** The garden round the house, when the landscape is on. */
  site: Garden | null;
  /** The plan's own patios and driveways, shown with or without the rest of the garden. */
  paving: Paving[];
  /** What people put in the garden besides: pools, planting, walls and the rest. */
  things?: GardenThing[];
  /** For a house of several floors: each floor's ceiling, at its height or of a house with extensions, whose ceilings have their own height (absent otherwise: ceilings sit under `slabs` at `wallHeight`). */
  ceilings?: Array<Plate & { z: number }>;
  /** Each piece of furniture, for drawing from its 3D model where there is one; its boxes above are the fallback. */
  furniture?: FurniturePlacement[];
  /** A pitched roof, in pieces (a flat roof is boxes). */
  roofs?: RoofPiece[];
  /** The small roofs of gabled porches, dormers and detached garages, drawn on their own. */
  elementRoofs?: RoofPiece[];
  /** The walls on the outside of the house, so doors in them can take the front door colour. */
  externalWallIds?: ReadonlySet<Id>;
  /** Each floor's outline, extensions left off, and where its walls stand from and to: what bands, cornices and rafters are set out from. None in a cutaway. */
  storeys?: Storey[];
  /** The highest point of the house, roof included. */
  top?: number;
  /** Holes in the ground under the house: a pool let into it, or stairs down to a basement. */
  wells?: Rect[];
}

export interface Storey {
  outline: Ring;
  z0: number;
  z1: number;
}

export interface FurniturePlacement {
  item: Furniture;
  /** The floor it stands on, m. */
  z: number;
  /** The style of the room it stands in, when the room has its own. */
  style?: InteriorStyle;
  /** For a bath, a basin and the like: the metal chosen for the room's taps. */
  metal?: RoomFittings["metal"];
  /** In a cutaway, nothing rises more than this above its floor. */
  cap: number;
  /** What else is on the floor, and how high the ceiling is: for a piece that stands on another or hangs. */
  among?: Iterable<Furniture>;
  ceiling?: number;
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
  /** What a hipped roof has besides its hips, and how far any roof stands out; the usual when absent. */
  roofProfile?: RoofProfile;
  eaves?: Eaves;
  /** Leave porches, chimneys and dormers off: the building model adds them once the whole roof is known. */
  skipElements?: boolean;
  /** There are rooms under this floor, so a pool on it stands on the floor rather than being let into it. */
  overRooms?: boolean;
}

export const CUTAWAY_HEIGHT = 1.2;
const FRAME = 0.05;
const GLASS = 0.02;
const DOOR_OPEN = Math.PI / 6;
/**
 * Sills and lintels reach this far into the wall either side, so no hairline
 * crack opens where their faces meet the wall's and the reveal shows through.
 */
const LAP = 0.002;
/** Anything run on past its corner by less than this ends at it, m. */
const TOUCH = 1e-4;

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

  const extensions = extensionParts(level);
  const onExtension = extensionWallIds(level);
  for (const axis of geometry.axes.values()) if (!onExtension.has(axis.wall.id)) wallHeight = Math.max(wallHeight, axis.wall.height);
  for (const axis of geometry.axes.values()) wallPieces(level, axis, options, boxes, extensions.find((x) => x.innerWallId === axis.wall.id));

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
      ...(room.floorTone ? { tone: room.floorTone } : {}),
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
  const pools = options.furniture && !options.overRooms ? Object.values(level.furniture).filter(canSink) : [];
  const wells = pools.map(poolHole);
  if (wells.length) for (const f of floors) f.polygons = f.polygons.flatMap((p) => difference(p, wells.map(rectToPolygon)));
  if (options.furniture) {
    const cap = options.cutaway ? CUTAWAY_HEIGHT : Infinity;
    const ownStyles = itemRoomStyles(level);
    const all = Object.values(level.furniture);
    for (const item of all) {
      const style = ownStyles.get(item.id);
      const metal = isSanitary(item.kind) ? level.rooms[roomAtPoint(level, item.position) ?? ""]?.fittings?.metal : undefined;
      // Lights hang from a ceiling the cut takes away.
      if (options.cutaway && mountOf(item.kind) === "ceiling") continue;
      const ceiling = level.defaultWallHeight;
      const foot = footOf(item, all, ceiling, (f) => ownStyles.get(f.id));
      if (foot >= cap) continue;
      // Only the edge and handrails of a pool let into the floor are above it.
      const own = pools.includes(item) ? [...furnitureBoxes(item, cap).filter((b) => b.tone !== "pool"), ...basin(item)] : furnitureBoxes(item, cap, foot);
      boxes.push(...own.map((b) => (style ? { ...b, style } : b)));
      furniture.push({ item, z: 0, cap, ...(mountOf(item.kind) === "floor" ? {} : { among: all, ceiling }), ...(style ? { style } : {}), ...(metal ? { metal } : {}) });
    }
  }

  // A pitched roof, or a flat one with a parapet, sitting on the walls.
  const outline = env.ok ? env.info.outsideRing : null;
  const house = houseOutline(level);
  const plates = house ? platesOver(house.ring) : [];
  const slabs = plates.map((p) => p.rect);
  const pitched = options.roofForm === "hipped" || options.roofForm === "gabled" ? options.roofForm : null;
  let roofs: RoofPiece[] | undefined;
  if (options.roof && outside && outline && !options.cutaway) {
    const ridge = options.gableFacing ? ridgeAxis(options.gableFacing, rearSideOf(level)) : undefined;
    // On its own a floor's model stands at zero, wherever the floor is in the house.
    const made = floorRoof(level.elevation ? { ...level, elevation: 0 } : level, { pitched, pitch: options.roofPitch === undefined ? undefined : pitchRadians(options.roofPitch), ridge, eaves: options.eaves, profile: options.roofProfile, wallTop: wallHeight });
    boxes.push(...made.boxes);
    if (pitched || made.pieces.length) roofs = made.pieces;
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

  let top = Math.max(roofs ? roofTop(roofs) : 0, pitched && roofs ? 0 : wallHeight + (options.roof && !options.cutaway ? ROOF_SLAB + PARAPET : 0), ...extensions.map((x) => x.height));
  let elementRoofs: RoofPiece[] | undefined;
  if (!options.cutaway && !options.skipElements) {
    const flatTop = options.roof && !pitched ? wallHeight + ROOF_SLAB + PARAPET : null;
    const extra = elementGeometry(level, { z: 0, roofs: roofs ?? [], flatTop, wallsTop: wallHeight });
    boxes.push(...extra.boxes);
    if (extra.roofs.length) elementRoofs = extra.roofs;
    top = Math.max(top, elementsTop(extra.boxes, extra.roofs));
  }
  const garages = groundsGeometry(level);
  boxes.push(...garages.boxes);
  if (garages.roofs.length) elementRoofs = [...(elementRoofs ?? []), ...garages.roofs];
  const externalWallIds = new Set([...geometry.axes.values()].filter((a) => a.wall.role === "external").map((a) => a.wall.id));
  return { boxes, floors, outside, outline, slabs, wallHeight, labels, ...(extensions.length || plates.some((p) => p.shape) ? { ceilings: [...plates.map((p) => ({ ...p, z: wallHeight })), ...extensions.map((x) => ({ rect: x.rect, z: x.height }))] } : {}), externalWallIds, site: options.landscape && outside ? buildGarden(level, options.site) : null, paving: pavingOf(level, options.site), ...(thingsOf(level).length ? { things: thingsOf(level) } : {}), furniture, ...(roofs ? { roofs } : {}), ...(elementRoofs ? { elementRoofs } : {}), ...(house && options.roof && !options.cutaway ? { storeys: [{ outline: house.ring, z0: 0, z1: wallHeight }] } : {}), ...(wells.length ? { wells } : {}), top };
}

/** The highest point of a set of element boxes and roofs. */
export function elementsTop(boxes: readonly Box[], roofs: readonly RoofPiece[]): number {
  return Math.max(0, ...boxes.map((b) => b.z0 + b.height), roofs.length ? roofTop(roofs) : 0);
}

/** Solid wall between openings, sills and lintels around them, and the glass and doors in them. */
function wallPieces(level: Level, axis: WallAxis, options: HouseModelOptions, out: Box[], behind?: ExtensionParts) {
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
  // An end is buried where another wall, at least as thick and as tall, meets this one at that
  // vertex, or runs past it: left in, the end would lie flush in that wall's face and flicker through its paint.
  const buriedAt = (vertexId: Id, at: Point2) =>
    Object.values(level.walls).some((w) => {
      if (w.id === wall.id || w.thickness < t - 1e-6 || w.height < full - 1e-6) return false;
      if (w.startVertexId === vertexId || w.endVertexId === vertexId) return true;
      const other = deriveLevelGeometry(level).axes.get(w.id);
      if (!other || other.orientation === axis.orientation) return false;
      const [dx, dy] = [at.x - other.start.x, at.y - other.start.y];
      const along = dx * other.dir.x + dy * other.dir.y;
      if (Math.abs(dx * other.normal.x + dy * other.normal.y) > 1e-3 || along < 0 || along > other.length) return false;
      // Not where it would show through a door or window.
      return !Object.values(level.openings).some((o) => o.wallId === w.id && along + t / 2 > o.offset && along - t / 2 < o.offset + o.width);
    });
  const ends: [boolean, boolean] = [buriedAt(wall.startVertexId, pointAtParam(axis, 0)), buriedAt(wall.endVertexId, pointAtParam(axis, axis.length))];
  // The house wall behind an extension stops at the extension's side walls, and
  // where one of the two is taller it's an outside wall, facing out over the other.
  const split = behind ? Math.min(behind.height, level.walls[behind.hostWallId].height) : Infinity;
  const overlooks = behind ? (behind.height < full - 1e-6 ? { side: -1, of: behind.hostWallId } : { side: 1, of: behind.frontWallId }) : null;
  const over = overlooks ? { outward: { x: axis.normal.x * overlooks.side, y: axis.normal.y * overlooks.side }, wall: level.walls[overlooks.of] } : null;
  const reach = behind ? -t / 2 : t / 2;
  // Where two outside walls meet at another angle than a right one, each runs just as far as the corner of their outside faces.
  const corner = (vertexId: Id): number => {
    if (!external || behind) return reach;
    const next = [...deriveLevelGeometry(level).axes.values()].find((a) => a.wall.id !== wall.id && a.wall.role === "external" && (a.wall.startVertexId === vertexId || a.wall.endVertexId === vertexId));
    if (!next || (next.orientation !== "oblique" && axis.orientation !== "oblique")) return reach;
    const turn = Math.acos(Math.max(-1, Math.min(1, axis.dir.x * next.dir.x + axis.dir.y * next.dir.y)));
    return (t / 2) * Math.tan(turn / 2);
  };
  const [reach0, reach1] = [corner(wall.startVertexId), corner(wall.endVertexId)];
  const piece = (kind: Box["kind"], s0: number, s1: number, z0: number, z1: number, depth = t, offset = 0, openingId?: Id) => {
    if (s1 - s0 < 1e-4 || z1 - z0 < 1e-4) return;
    const solid = kind === "wall" || kind === "lintel" || kind === "sill";
    if (solid && z0 < split - 1e-4 && z1 > split + 1e-4) {
      piece(kind, s0, s1, z0, split, depth, offset, openingId);
      piece("wall", s0, s1, split, z1, depth, offset, openingId);
      return;
    }
    const open = over && solid && z0 >= split - 1e-4 ? over : null;
    const faced = open ? { outward: open.outward, ...(open.wall.finish ? { finish: { exterior: open.wall.finish, ...(open.wall.finishColour ? { colour: open.wall.finishColour } : {}) } } : {}) } : null;
    const buried: [boolean, boolean] = [ends[0] && s0 <= -Math.max(reach0, TOUCH) + 1e-6 && depth === t, ends[1] && s1 >= axis.length + Math.max(reach1, TOUCH) - 1e-6 && depth === t];
    const mid = pointAtParam(axis, (s0 + s1) / 2);
    const paint = solid && !open ? paintOf(mid) : undefined;
    out.push({
      kind,
      center: { x: mid.x + axis.normal.x * offset, y: mid.y + axis.normal.y * offset },
      z0,
      length: s1 - s0,
      depth,
      height: z1 - z0,
      angle,
      wallId: open ? open.wall.id : wall.id,
      ...(faced ?? (outward && solid ? { outward, ...(finish ? { finish } : {}) } : {})),
      ...(paint ? { paint } : {}),
      ...(buried[0] || buried[1] ? { buried } : {}),
      ...(openingId ? { openingId } : {}),
    });
  };

  /** A round-headed or round window: the wall filled in round it, its frame, glass and bars. */
  const shaped = (o: Window, shape: WindowShape, s0: number, s1: number, z0: number, z1: number) => {
    const put = (kind: Box["kind"], cut: NonNullable<Box["cut"]>, a0: number, a1: number, b0: number, b1: number, depth: number) => {
      const from = out.length;
      piece(kind, a0, a1, b0, b1, depth, 0, kind === "wall" ? undefined : o.id);
      for (const b of out.slice(from)) b.cut = cut;
    };
    put("wall", { shape, part: "around", lap: LAP }, s0 - LAP, s1 + LAP, z0, z1, t);
    put("frame", { shape, part: "ring" }, s0, s1, z0, z1, t * 0.6);
    put("glass", { shape, part: "inside" }, s0 + FRAME / 2, s1 - FRAME / 2, z0 + FRAME / 2, z1 - FRAME / 2, GLASS);
    for (const bar of windowBars(o.style ?? "casement", shape, s0 + FRAME, s1 - FRAME, z0 + FRAME, z1 - FRAME)) piece("frame", bar.s0, bar.s1, bar.z0, bar.z1, bar.depth * t, 0, o.id);
  };

  const openings = Object.values(level.openings)
    .filter((o) => o.wallId === wall.id)
    .sort((a, b) => a.offset - b.offset);
  // Runs extend half a thickness past each end so corners and junctions close up.
  let cursor = -reach0;
  for (const o of openings) {
    const s0 = Math.max(o.offset, 0);
    const s1 = Math.min(o.offset + o.width, axis.length);
    piece("wall", cursor, s0, 0, height);
    cursor = Math.max(cursor, s1);
    const bottom = o.kind === "window" ? o.sillHeight : 0;
    const top = Math.min(bottom + o.height, full);
    if (o.kind === "window") {
      const from = out.length;
      piece("sill", s0 - LAP, s1 + LAP, 0, Math.min(bottom, height));
      if (o.shape === "round" && !o.bay) for (const b of out.slice(from)) b.plain = true;
      if (o.bay && outward) {
        out.push(...bayBoxes(axis, o, full, height < full ? height : undefined));
      } else if (o.shape && outward && top <= height + 1e-9) {
        shaped(o, o.shape, s0, s1, bottom, top);
      } else if (bottom < height) {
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
          const w = shutterWidth(o.width);
          const d = -(t / 2 + 0.03);
          piece("shutter", s0 - SHUTTER_GAP - w, s0 - SHUTTER_GAP, bottom, top, 0.04, d, o.id);
          piece("shutter", s1 + SHUTTER_GAP, s1 + SHUTTER_GAP + w, bottom, top, 0.04, d, o.id);
        }
      }
    } else if (o.garage) {
      // A garage door, shut: a panel across the opening, in four sections standing a little proud.
      const shutTop = Math.min(top, height);
      piece("seam", s0, s1, 0, shutTop, 0.04, 0, o.id);
      const section = top / 4;
      for (let k = 0; k < 4 && k * section < shutTop - 0.05; k++) piece("garage", s0 + 0.02, s1 - 0.02, k * section + 0.015, Math.min((k + 1) * section - 0.015, shutTop), 0.02, -0.03, o.id);
    } else if (!o.open) {
      // The door leaf, a little open, hinged at its jamb and swinging to its side. With the whole
      // house up, outside doors are shut: ajar, a front door shows the room behind and not its own colour.
      const shut = external && !options.cutaway;
      const ajar = shut ? 0 : DOOR_OPEN;
      const hingeAtStart = o.hinge !== "end";
      const hinge = pointAtParam(axis, hingeAtStart ? s0 : s1);
      const side = o.swingSide === "right" ? -1 : 1;
      const along = hingeAtStart ? 1 : -1;
      const toward = { x: axis.dir.x * along, y: axis.dir.y * along };
      const n = { x: axis.normal.x * side, y: axis.normal.y * side };
      const d = { x: toward.x * Math.cos(ajar) + n.x * Math.sin(ajar), y: toward.y * Math.cos(ajar) + n.y * Math.sin(ajar) };
      const w = s1 - s0;
      const inset = shut ? 0 : t / 2;
      const base = { x: hinge.x + n.x * inset, y: hinge.y + n.y * inset };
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
    const from = out.length;
    piece("lintel", s0 - LAP, s1 + LAP, top, height);
    if (o.kind === "window" && o.shape && !o.bay) for (const b of out.slice(from)) b.plain = true;
  }
  piece("wall", cursor, axis.length + reach1, 0, height);
}

/** How high the round head of an arched window is: a half circle, or flatter on a wide one. */
export const archRise = (width: number, height: number) => Math.min(width / 2, height * 0.5);

/** The outline of a window that isn't square, counterclockwise from its bottom left, in a box from `s0`, `z0` to `s1`, `z1`. */
export function windowOutline(shape: WindowShape, s0: number, s1: number, z0: number, z1: number, steps = 24): Array<{ s: number; z: number }> {
  const [cx, rx] = [(s0 + s1) / 2, (s1 - s0) / 2];
  if (shape === "round") return Array.from({ length: steps * 2 }, (_, i) => (i / steps) * Math.PI).map((a) => ({ s: cx + Math.cos(a) * rx, z: (z0 + z1) / 2 + (Math.sin(a) * (z1 - z0)) / 2 }));
  const rise = archRise(s1 - s0, z1 - z0);
  return [{ s: s0, z: z0 }, { s: s1, z: z0 }, ...Array.from({ length: steps + 1 }, (_, i) => (i / steps) * Math.PI).map((a) => ({ s: cx + Math.cos(a) * rx, z: z1 - rise + Math.sin(a) * rise }))];
}

/** A window's bars by its style and shape: a round one's cross in the middle, and an arched one's are its style's under the arch with one up the middle of it. */
export function windowBars(style: WindowStyle, shape: WindowShape | undefined, s0: number, s1: number, z0: number, z1: number): ReturnType<typeof glazingBars> {
  if (!shape) return glazingBars(style, s0, s1, z0, z1);
  if (style === "picture") return [];
  const [cx, cz, half] = [(s0 + s1) / 2, (z0 + z1) / 2, 0.015];
  if (shape === "round") return [{ s0: cx - half, s1: cx + half, z0, z1, depth: 0.3 }, { s0, s1, z0: cz - half, z1: cz + half, depth: 0.3 }];
  const spring = z1 - archRise(s1 - s0, z1 - z0);
  const under = spring - z0 > 0.3 ? [...glazingBars(style, s0, s1, z0, spring), { s0, s1, z0: spring - half * 1.5, z1: spring + half * 1.5, depth: 0.5 }] : [];
  return s1 - s0 > 0.7 ? [...under, { s0: cx - half, s1: cx + half, z0: spring, z1, depth: 0.3 }] : under;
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
  if (style === "panes") {
    const panes = Math.max(2, Math.round(width / 1.15));
    return Array.from({ length: panes - 1 }, (_, i) => upright(s0 + (width * (i + 1)) / panes, FRAME * 0.8, 0.55));
  }
  // A slim steel grid of near-square panes.
  const cols = Math.max(2, Math.round(width / 0.4));
  const rows = Math.max(2, Math.round(height / 0.4));
  const bars = [];
  for (let i = 1; i < cols; i++) bars.push(upright(s0 + (width * i) / cols, 0.025, 0.3));
  for (let j = 1; j < rows; j++) bars.push(across(z0 + (height * j) / rows, 0.025, 0.3));
  return bars;
}
