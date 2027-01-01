import { SECTION_PITCH } from "@/domain/exterior/catalog";
import { extensionParts, houseOutline, openWings, type ExtensionParts } from "@/domain/exterior/extensions";
import { edgeNormal, isAngled, normalizeRing, offsetRing, outlineEdges, reflexVertices, SIDE_NORMAL, type EnvelopeSide } from "@/domain/geometry/outline";
import { difference, pointInRing, rectToPolygon, type Ring } from "@/domain/geometry/polygons";
import type { Rect } from "@/domain/geometry/vector";
import type { Eaves, RoofProfile } from "@/domain/project/schema";
import type { Id, Level, SectionRoof, Wall } from "@/domain/plan/types";
import { roofAt } from "./exteriorElements";
import type { Box } from "./houseModel";
import { platesOver, subtractRects } from "./plates";
import { EAVES_OUT, leanToRoof, pitchedRoof, pitchRadians, ROOF_FASCIA, ROOF_OVERHANG, roofHeight, roofTop, SILL_CLEARANCE, type RectSide, type RoofPiece } from "./roofModel";

/**
 * The roofs over one floor, section by section: the house's own form over the
 * main part and any wing left under it, then a roof apiece for the wings and
 * extensions that have their own. Where a section's roof stands higher than
 * the wall it meets, it runs back into the house's roof until it is buried
 * there, which draws the valley. No WebGL here.
 */

export const ROOF_SLAB = 0.25;
export const PARAPET = 0.3;
export const PARAPET_THICKNESS = 0.15;
/** An extension's eaves stand out less than the house's. */
const EXTENSION_OVERHANG = 0.25;
/** How far a section's roof reaches into the wall behind it, so no gap shows. */
const TUCK = 0.1;
/** A lean-to keeps at least this slope, however little room there is above it. */
const LEAST_SLOPE = Math.tan((3 * Math.PI) / 180);
const TINY = 1e-6;
/** How far a flat roof with deep eaves floats out past the walls. */
const FLAT_OVERHANG = 0.9;

const BACK: Record<EnvelopeSide, RectSide> = { north: "minY", south: "maxY", east: "minX", west: "maxX" };
const FRONT: Record<EnvelopeSide, RectSide> = { north: "maxY", south: "minY", east: "maxX", west: "minX" };
const ALONG_X = (facing: EnvelopeSide) => facing === "north" || facing === "south";
const outward = (side: RectSide) => (side === "minX" || side === "minY" ? -1 : 1);
const grow = (r: Rect, side: RectSide, by: number): Rect => ({ ...r, [side]: r[side] + outward(side) * by });

/** Which part of the house a roof covers, when it isn't the main part. */
export interface RoofSection {
  kind: "extension" | "wing";
  /** The extension's id (its ground floor's), or the wall at the end of the wing. */
  id: Id;
}

export interface FloorRoof {
  pieces: RoofPiece[];
  boxes: Box[];
}

export interface FloorRoofOptions {
  /** The house's own roof; null when it's flat. */
  pitched: "hipped" | "gabled" | null;
  pitch?: number;
  ridge?: "x" | "y";
  /** How far it stands out; on a flat roof, deep does away with the parapet. */
  eaves?: Eaves;
  profile?: RoofProfile;
  /** The top of the house's walls on this floor. */
  wallTop: number;
  /** The floor above: its outline and where it stands. */
  above?: { outline: Ring; floor: number } | null;
  /** Whether an extension carries on up past this floor, and so has no roof here. */
  built?: (x: ExtensionParts) => boolean;
}

const rectBox = (kind: Box["kind"], r: Rect, z0: number, height: number): Box => ({
  kind,
  center: { x: (r.minX + r.maxX) / 2, y: (r.minY + r.maxY) / 2 },
  z0,
  length: r.maxX - r.minX,
  depth: r.maxY - r.minY,
  height,
  angle: 0,
});

export { subtractRects };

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
    if (e.oblique) {
      const out = edgeNormal(e);
      return { kind: "parapet", center: { x: (e.start.x + e.end.x) / 2 - out.x * (t / 2), y: (e.start.y + e.end.y) / 2 - out.y * (t / 2) }, z0, length: e.length, depth: t, height: PARAPET, angle: Math.atan2(e.end.y - e.start.y, e.end.x - e.start.x) };
    }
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

/** The parts of a parapet no floor above stands on. */
function exposedParapets(outline: Ring, z0: number, above: Ring | null): Box[] {
  const all = parapets(outline, z0);
  if (!above) return all;
  const out: Box[] = [];
  for (const p of all) {
    if (isAngled(outline) || isAngled(above)) {
      if (!pointInRing(above, p.center)) out.push(p);
      continue;
    }
    const horizontal = Math.abs(p.angle) < 1e-9;
    const c = horizontal ? p.center.x : p.center.y;
    const cuts = [c - p.length / 2, ...above.map((q) => (horizontal ? q.x : q.y)).filter((v) => v > c - p.length / 2 && v < c + p.length / 2), c + p.length / 2].sort((a, b) => a - b);
    for (let k = 0; k + 1 < cuts.length; k++) {
      const [a, b] = [cuts[k], cuts[k + 1]];
      if (b - a < TINY) continue;
      const mid = (a + b) / 2;
      if (pointInRing(above, horizontal ? { x: mid, y: p.center.y } : { x: p.center.x, y: mid })) continue;
      out.push({ ...p, length: b - a, center: horizontal ? { x: mid, y: p.center.y } : { x: p.center.x, y: mid } });
    }
  }
  return out;
}

const facingOf = (wall: Wall | undefined): Box["finish"] => (wall?.finish ? { exterior: wall.finish, ...(wall.finishColour ? { colour: wall.finishColour } : {}) } : undefined);

/** Everything over a floor that the floor above doesn't cover. */
export function floorRoof(level: Level, o: FloorRoofOptions): FloorRoof {
  const house = houseOutline(level);
  if (!house) return { pieces: [], boxes: [] };
  const above = o.above?.outline.length ? o.above : null;
  const wings = level.wingRoofs ? openWings(level, above?.outline ?? null).filter((w) => level.wingRoofs![w.wallId]) : [];
  const rest: Ring[] = wings.length ? difference({ outer: house.ring, holes: [] }, wings.map((w) => rectToPolygon(w.rect))).map((p) => normalizeRing(p.outer)) : [house.ring];

  const pieces: RoofPiece[] = [];
  const boxes: Box[] = [];
  for (const ring of rest) {
    if (o.pitched && !above) pieces.push(...pitchedRoof(o.pitched, ring, o.wallTop, o.pitch, o.ridge, { eaves: o.eaves, profile: o.profile }));
    else if (o.pitched && above && !isAngled(ring) && !isAngled(above.outline)) pieces.push(...leanToRoof(ring, above.outline, o.wallTop, above.floor, o.eaves === "deep" ? 0.7 : o.eaves ? EAVES_OUT[o.eaves] : undefined));
    else if (!o.pitched && !above && o.eaves === "deep") {
      // A slab floating out past the walls all round, with nothing on its edge.
      for (const { rect, shape } of platesOver(offsetRing(ring, FLAT_OVERHANG))) boxes.push({ ...rectBox("roof", rect, o.wallTop, ROOF_SLAB), ...(shape ? { shape } : {}) });
    } else {
      // With slim eaves the walls run up past the roof, and its edge doesn't show.
      const hidden = o.eaves === "slim" && !above;
      const plates = platesOver(hidden ? offsetRing(ring, -PARAPET_THICKNESS / 2) : ring, [], above?.outline ?? null);
      for (const { rect, shape } of plates) boxes.push({ ...rectBox("roof", rect, o.wallTop, ROOF_SLAB), ...(shape ? { shape } : {}) });
      if (plates.length) boxes.push(...exposedParapets(ring, o.wallTop + ROOF_SLAB, above?.outline ?? null).map((b) => (hidden ? { ...b, z0: o.wallTop, height: b.height + ROOF_SLAB } : b)));
    }
  }

  // What a section's roof runs back into: the roofs before it, or the wall of the floor above.
  const behind = (x: number, y: number): number | null => (above && pointInRing(above.outline, { x, y }) ? Infinity : roofAt(pieces, { x, y }));
  const add = (made: FloorRoof) => {
    pieces.push(...made.pieces);
    boxes.push(...made.boxes);
  };
  const common = { houseTop: o.wallTop, sills: above ? above.floor + SILL_CLEARANCE : Infinity, behind };
  const own = wings.map((w) => sectionRoof({ ...common, section: { kind: "wing", id: w.wallId }, rect: w.rect, facing: w.facing, roof: level.wingRoofs![w.wallId], top: o.wallTop, thickness: PARAPET_THICKNESS, overhang: ROOF_OVERHANG, wall: facingOf(level.walls[w.wallId]) }));
  own.forEach(add);
  const extensions = extensionParts(level).filter((x) => !o.built?.(x)).map((x) =>
    sectionRoof({
      ...common,
      section: { kind: "extension", id: x.extension.base ?? x.extension.id },
      rect: x.rect,
      facing: x.facing,
      roof: x.extension.roof,
      top: level.elevation + x.height,
      thickness: level.walls[x.innerWallId]?.thickness ?? 0.3,
      overhang: EXTENSION_OVERHANG,
      wall: facingOf(level.walls[x.frontWallId]),
    }),
  );
  extensions.forEach(add);
  return { pieces, boxes };
}

interface SectionInput {
  section: RoofSection;
  /** Its plan, from the wall it stands against to its front. */
  rect: Rect;
  facing: EnvelopeSide;
  roof: SectionRoof;
  /** The top of its own walls, and of the house's. */
  top: number;
  houseTop: number;
  /** How thick the wall behind it is. */
  thickness: number;
  overhang: number;
  /** The facing its gable ends and parapets take, when not the house's. */
  wall: Box["finish"];
  /** A single slope keeps under this height: the window sills of a floor above. */
  sills: number;
  behind: (x: number, y: number) => number | null;
}

function sectionRoof(s: SectionInput): FloorRoof {
  const back = BACK[s.facing];
  const front = FRONT[s.facing];
  const sides: RectSide[] = ALONG_X(s.facing) ? ["minX", "maxX"] : ["minY", "maxY"];
  const taller = s.top > s.houseTop + 0.01;
  const { form, finish } = s.roof;
  const mark = { section: s.section, form, ...(finish ? { roofFinish: finish } : {}), ...(s.wall ? { finish: s.wall } : {}) };

  if (form === "flat") {
    // Standing above the house, it covers the wall between them and has a parapet that side too.
    const r = taller ? grow(s.rect, back, s.thickness) : s.rect;
    const z = s.top + ROOF_SLAB;
    const ring = rectToPolygon(r).outer;
    const edges = parapets(ring, z);
    const open = outlineEdges(ring).map((e) => taller || SIDE_NORMAL[e.facing].x !== -SIDE_NORMAL[s.facing].x || SIDE_NORMAL[e.facing].y !== -SIDE_NORMAL[s.facing].y);
    return { pieces: [], boxes: [rectBox("roof", r, s.top, ROOF_SLAB), ...edges.filter((_, i) => open[i])].map((b) => ({ ...b, ...mark })) };
  }

  const eaves: Record<RectSide, boolean> = { minX: false, maxX: false, minY: false, maxY: false };
  if (form !== "lean_to") for (const side of sides) eaves[side] = true;
  if (form !== "gabled") eaves[front] = true;
  let rect = grow(s.rect, back, taller ? s.thickness : TUCK);
  for (const side of [front, ...sides]) if (eaves[side]) rect = grow(rect, side, s.overhang);
  const { pitch = SECTION_PITCH[form].default } = s.roof;
  let slope = Math.tan(pitchRadians(pitch));
  const depth = Math.abs(rect[front] - s.rect[back]);
  if (form === "lean_to") slope = Math.min(slope, Math.max(LEAST_SLOPE, (s.sills - s.top - ROOF_FASCIA) / depth));
  const piece: RoofPiece = { rect, z0: s.top, skirt: ROOF_FASCIA, slope, eaves, gable: true, ...mark };
  if (taller || roofTop([piece]) <= s.houseTop + TINY) return { pieces: [piece], boxes: [] };

  // The part of it above the house's walls carries on back into the house's roof.
  const lift = s.houseTop - s.top;
  const inset = Math.max(0, (lift - ROOF_FASCIA) / slope);
  let run = { ...rect, [back]: s.rect[back] };
  for (const side of [front, ...sides]) run = grow(run, side, -(eaves[side] ? inset : side === front ? TUCK : 0));
  const reach = runBack(s, { ...piece, rect: grow(run, back, 40), z0: s.houseTop, skirt: ROOF_FASCIA + slope * inset - lift });
  if (!reach) return { pieces: [piece], boxes: [] };
  return { pieces: [piece, { ...piece, rect: grow(run, back, reach), z0: s.houseTop, skirt: ROOF_FASCIA + slope * inset - lift }], boxes: [] };
}

/** How far behind the wall a section's roof still shows above what's there; 0 when it's buried at once. */
function runBack(s: SectionInput, piece: RoofPiece): number {
  const STEP = 0.1;
  const back = BACK[s.facing];
  const dir = outward(back);
  const [lo, hi] = ALONG_X(s.facing) ? [piece.rect.minX, piece.rect.maxX] : [piece.rect.minY, piece.rect.maxY];
  const across = Array.from({ length: 13 }, (_, i) => lo + ((hi - lo) * i) / 12);
  for (let d = STEP; d <= 25; d += STEP) {
    let shows = false;
    for (const a of across) {
      const [x, y] = ALONG_X(s.facing) ? [a, s.rect[back] + dir * d] : [s.rect[back] + dir * d, a];
      const there = s.behind(x, y);
      if (there !== null && roofHeight(piece, x, y) > there + 1e-3) shows = true;
    }
    if (!shows) return d === STEP ? 0 : d;
  }
  // It never meets the house's roof, as beside a ridge running its way: it ends in a gable over the wall.
  return s.thickness;
}
