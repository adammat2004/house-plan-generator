import { deriveLevelGeometry } from "@/domain/geometry/derive";
import { roundToPrecision } from "@/domain/geometry/numeric";
import type { WallAxis } from "@/domain/geometry/walls";
import { DOOR_PRESET, WINDOW_PRESET } from "@/domain/plan/defaults";
import type { ElementKind, Id, Level, Point2, WindowStyle } from "@/domain/plan/types";

/** What can be put on the outside of the house: a porch, chimney or dormer, or a door or window. */
export type PartKind = ElementKind | "window" | "door";

/** A door's or window's size: how wide and tall, and how high off its floor it starts (0 for a door). */
export interface OpeningSize {
  width: number;
  height: number;
  sill: number;
  /** How a window of this size is divided, where it isn't the usual way. */
  style?: WindowStyle;
}
/** The usual size of a new door or window. */
export const OPENING_SIZE: Record<"window" | "door", OpeningSize> = {
  window: { width: WINDOW_PRESET.width, height: WINDOW_PRESET.height, sill: WINDOW_PRESET.sillHeight },
  door: { width: DOOR_PRESET.width, height: DOOR_PRESET.height, sill: 0 },
};

export const isOpeningKind = (kind: PartKind): kind is "window" | "door" => kind === "window" || kind === "door";

/**
 * Where a porch, chimney, dormer, door or window lands when it's dragged in 3D: the
 * outside wall under the pointer (or the nearest one to the point on the
 * roof or ground it's over) and how far along it. Plan metres; no WebGL.
 */

export interface Spot {
  wallId: Id;
  offset: number;
}

/** How near a picked centre has to come to a door's or the wall's middle to snap to it. */
export const SNAP = 0.25;
/** Positions otherwise round to this. */
export const STEP = 0.05;
/** The farthest a point on the roof or ground can be from a wall's face and still choose it. */
const REACH = 4;

/** Outside walls of a floor, by id. */
export function outsideAxes(level: Level): Map<Id, WallAxis> {
  const out = new Map<Id, WallAxis>();
  for (const [id, axis] of deriveLevelGeometry(level).axes) if (axis.wall.role === "external") out.set(id, axis);
  return out;
}

/** How far along a wall a plan point is, measured from its start. */
export const alongWall = (axis: WallAxis, p: Point2) => (p.x - axis.start.x) * axis.dir.x + (p.y - axis.start.y) * axis.dir.y;

/** The outward side of an outside wall (outside walls run counterclockwise, so it's to the right of the axis). */
export const outwardOf = (axis: WallAxis): Point2 => ({ x: -axis.normal.x, y: -axis.normal.y });

/** A point on a wall's outside face, `s` along it. */
export function facePoint(axis: WallAxis, s: number): Point2 {
  const out = outwardOf(axis);
  const half = axis.wall.thickness / 2;
  return { x: axis.start.x + axis.dir.x * s + out.x * half, y: axis.start.y + axis.dir.y * s + out.y * half };
}

/** The wall's direction, radians CCW from +x. */
export const wallAngle = (axis: WallAxis) => Math.atan2(axis.dir.y, axis.dir.x);

/**
 * The outside wall nearest a plan point, within reach of its face, and how
 * far along it the point is. Only walls whose outside the point is on (or
 * near) count, so a point over the roof picks the eave below it.
 */
export function nearestWall(axes: ReadonlyMap<Id, WallAxis>, p: Point2, reach = REACH): { wallId: Id; along: number } | null {
  let best: { wallId: Id; along: number; distance: number } | null = null;
  for (const [wallId, axis] of axes) {
    const s = alongWall(axis, p);
    const clamped = Math.min(Math.max(s, 0), axis.length);
    const face = facePoint(axis, clamped);
    const out = outwardOf(axis);
    // Distance out from the face (negative is inside the house, under the roof).
    const across = (p.x - face.x) * out.x + (p.y - face.y) * out.y;
    const past = s - clamped;
    const distance = Math.hypot(Math.max(Math.abs(across), 0), past);
    if (distance > reach) continue;
    if (!best || distance < best.distance) best = { wallId, along: s, distance };
  }
  return best ? { wallId: best.wallId, along: best.along } : null;
}

/**
 * Centres a dragged part snaps to on a wall: its middle; for a porch its
 * doors, for a balcony its doors and windows; for a door or window, the doors and windows on the floors above
 * and below it on the same line, so they stack up.
 */
export function snapCentres(level: Level, axis: WallAxis, kind: PartKind, others: readonly Level[] = [], skip?: Id): number[] {
  const centres = [axis.length / 2];
  if (kind === "porch") for (const o of Object.values(level.openings)) if (o.wallId === axis.wallId && o.kind === "door" && !o.garage) centres.push(o.offset + o.width / 2);
  if (kind === "balcony") for (const o of Object.values(level.openings)) if (o.wallId === axis.wallId) centres.push(o.offset + o.width / 2);
  if (isOpeningKind(kind)) {
    for (const other of others) {
      if (other.id === level.id) continue;
      for (const [id, a] of outsideAxes(other)) {
        // On the same line: parallel and within a hand's width of this wall.
        if (Math.abs(a.dir.x * axis.dir.x + a.dir.y * axis.dir.y) < 0.999) continue;
        const gap = (a.start.x - axis.start.x) * axis.normal.x + (a.start.y - axis.start.y) * axis.normal.y;
        if (Math.abs(gap) > 0.15) continue;
        for (const o of Object.values(other.openings)) {
          if (o.wallId !== id || o.id === skip) continue;
          const mid = { x: a.start.x + a.dir.x * (o.offset + o.width / 2), y: a.start.y + a.dir.y * (o.offset + o.width / 2) };
          const along = alongWall(axis, mid);
          if (along > 0 && along < axis.length) centres.push(along);
        }
      }
    }
  }
  return centres;
}

/**
 * Where an element of `width` goes when its middle is wanted at `centre`
 * along a wall: kept on the wall, snapped to a door, a window on another
 * floor or the wall's middle when near one, else to the nearest 5 cm. Null when the wall is too short.
 */
export function offsetFor(level: Level, axis: WallAxis, kind: PartKind, width: number, centre: number, others: readonly Level[] = [], skip?: Id): number | null {
  if (axis.length < width - 1e-6) return null;
  const snapped = snapCentres(level, axis, kind, others, skip)
    .filter((c) => Math.abs(c - centre) <= SNAP)
    .sort((a, b) => Math.abs(a - centre) - Math.abs(b - centre))[0];
  const raw = snapped !== undefined ? snapped - width / 2 : Math.round((centre - width / 2) / STEP) * STEP;
  return roundToPrecision(Math.min(Math.max(raw, 0), axis.length - width));
}
