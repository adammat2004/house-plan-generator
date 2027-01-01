import type { Id, Point2 } from "../plan/types";
import { EPS } from "./numeric";
import { axialParam, distanceToAxis, isOrthogonal, type WallAxis } from "./walls";

export type WallEnd = "start" | "end";

/** A point where another wall's axis touches or crosses this wall's axis. */
export interface WallContact {
  otherWallId: Id;
  point: Point2;
  /** Distance along this wall's axis from its start. */
  s: number;
  /** Which end of this wall the contact is at, or null for the interior. */
  thisEnd: WallEnd | null;
  otherEnd: WallEnd | null;
  /** False for collinear walls meeting end to end. */
  perpendicular: boolean;
  /** The other wall's thickness; where they meet at an angle, the length of this wall it covers. */
  otherThickness: number;
}

export type ContactMap = Map<Id, WallContact[]>;

export interface ContactAnalysis {
  contacts: ContactMap;
  /** Pairs of collinear walls sharing more than a point. */
  overlaps: Array<[Id, Id]>;
}

function endAt(axis: WallAxis, s: number, eps: number): WallEnd | null {
  if (s <= eps) return "start";
  if (s >= axis.length - eps) return "end";
  return null;
}

function addContact(map: ContactMap, wallId: Id, contact: WallContact): void {
  const list = map.get(wallId);
  if (list) list.push(contact);
  else map.set(wallId, [contact]);
}

/** How far off a wall running at an angle a wall's end may be and still meet it: corners are kept to a millimetre. */
export const OBLIQUE_TOUCH = 0.0015;

/** Where two axes meet when at least one runs at an angle; null when they don't. */
function obliqueContact(a: WallAxis, b: WallAxis): Point2 | null {
  // Ends first: a wall ending on the other, or two corners in the same place, meet exactly at that end.
  for (const p of [a.start, a.end]) for (const q of [b.start, b.end]) if (Math.hypot(p.x - q.x, p.y - q.y) <= EPS) return p;
  for (const [p, on] of [[a.start, b], [a.end, b], [b.start, a], [b.end, a]] as const) if (distanceToAxis(on, p) <= OBLIQUE_TOUCH) return p;
  const cross = a.dir.x * b.dir.y - a.dir.y * b.dir.x;
  if (Math.abs(cross) < 1e-6) return null;
  const [dx, dy] = [b.start.x - a.start.x, b.start.y - a.start.y];
  const s = (dx * b.dir.y - dy * b.dir.x) / cross;
  const t = (dx * a.dir.y - dy * a.dir.x) / cross;
  if (s < 0 || s > a.length || t < 0 || t > b.length) return null;
  return { x: a.start.x + a.dir.x * s, y: a.start.y + a.dir.y * s };
}

/** The length of a wall of thickness `own` that one of thickness `other` covers either side of where they meet at an angle, doubled. */
function covered(a: WallAxis, b: WallAxis): number {
  const sin = Math.abs(a.dir.x * b.dir.y - a.dir.y * b.dir.x);
  const cos = Math.abs(a.dir.x * b.dir.x + a.dir.y * b.dir.y);
  return sin < 1e-3 ? 0 : (b.wall.thickness + a.wall.thickness * cos) / sin;
}

/** Pairwise contact analysis for wall axes. Degenerate ones are ignored here; validation rejects them separately. */
export function analyzeContacts(axes: Iterable<WallAxis>): ContactAnalysis {
  const list = [...axes].filter((a) => a.orientation !== "degenerate");
  const contacts: ContactMap = new Map();
  const overlaps: Array<[Id, Id]> = [];
  for (const axis of list) contacts.set(axis.wallId, []);

  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    for (let j = i + 1; j < list.length; j++) {
      const b = list[j];
      if (!isOrthogonal(a) || !isOrthogonal(b)) {
        const point = obliqueContact(a, b);
        if (point) recordPair(contacts, a, b, point, Math.abs(a.dir.x * b.dir.y - a.dir.y * b.dir.x) > 1e-3);
        continue;
      }
      if (a.orientation !== b.orientation) {
        const h = a.orientation === "horizontal" ? a : b;
        const v = h === a ? b : a;
        if (v.line < h.min - EPS || v.line > h.max + EPS) continue;
        if (h.line < v.min - EPS || h.line > v.max + EPS) continue;
        const point = { x: v.line, y: h.line };
        recordPair(contacts, a, b, point, true);
      } else {
        if (Math.abs(a.line - b.line) > EPS) continue;
        const overlap = Math.min(a.max, b.max) - Math.max(a.min, b.min);
        if (overlap > EPS) {
          overlaps.push([a.wallId, b.wallId]);
        } else if (overlap >= -EPS) {
          const at = Math.abs(a.max - b.min) <= EPS ? a.max : a.min;
          const point = a.orientation === "horizontal" ? { x: at, y: a.line } : { x: a.line, y: at };
          recordPair(contacts, a, b, point, false);
        }
      }
    }
  }

  for (const list of contacts.values()) list.sort((p, q) => p.s - q.s);
  return { contacts, overlaps };
}

function recordPair(contacts: ContactMap, a: WallAxis, b: WallAxis, point: Point2, perpendicular: boolean) {
  const sa = clampParam(a, axialParam(a, point));
  const sb = clampParam(b, axialParam(b, point));
  const straight = isOrthogonal(a) && isOrthogonal(b);
  const aEnd = endAt(a, sa, straight ? EPS : OBLIQUE_TOUCH);
  const bEnd = endAt(b, sb, straight ? EPS : OBLIQUE_TOUCH);
  addContact(contacts, a.wallId, {
    otherWallId: b.wallId,
    point,
    s: sa,
    thisEnd: aEnd,
    otherEnd: bEnd,
    perpendicular,
    otherThickness: straight ? b.wall.thickness : covered(a, b),
  });
  addContact(contacts, b.wallId, {
    otherWallId: a.wallId,
    point,
    s: sb,
    thisEnd: bEnd,
    otherEnd: aEnd,
    perpendicular,
    otherThickness: straight ? a.wall.thickness : covered(b, a),
  });
}

function clampParam(axis: WallAxis, s: number): number {
  return Math.max(0, Math.min(axis.length, s));
}

export function connectedWallIds(contacts: ContactMap, wallId: Id): Set<Id> {
  return new Set((contacts.get(wallId) ?? []).map((c) => c.otherWallId));
}
