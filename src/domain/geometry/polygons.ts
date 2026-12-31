import * as polygonClippingNs from "polygon-clipping";
import type { MultiPolygon as PcMultiPolygon, Polygon as PcPolygon, Ring as PcRing } from "polygon-clipping";
import type { Point2 } from "../plan/types";
import { EPS } from "./numeric";
import { rectFromPoints, type Rect } from "./vector";

/**
 * Small adapter around polygon-clipping. The rest of the domain works with
 * Point2 rings; only this module knows the library's pair format.
 */

// polygon-clipping ships a default export in its ESM build but declares named exports.
const pc: typeof polygonClippingNs =
  (polygonClippingNs as unknown as { default?: typeof polygonClippingNs }).default ?? polygonClippingNs;

export type Ring = Point2[];

export interface PolygonWithHoles {
  outer: Ring;
  holes: Ring[];
}

export type MultiPolygon = PolygonWithHoles[];

function ringToPc(ring: Ring): PcRing {
  return ring.map((p) => [p.x, p.y] as [number, number]);
}

function polygonToPc(polygon: PolygonWithHoles): PcPolygon {
  return [ringToPc(polygon.outer), ...polygon.holes.map(ringToPc)];
}

function ringFromPc(ring: PcRing): Ring {
  const points = ring.map(([x, y]) => ({ x, y }));
  if (points.length > 1) {
    const first = points[0];
    const last = points[points.length - 1];
    if (Math.abs(first.x - last.x) <= EPS && Math.abs(first.y - last.y) <= EPS) points.pop();
  }
  return points;
}

function multiFromPc(mp: PcMultiPolygon): MultiPolygon {
  return mp.map((poly) => ({
    outer: ringFromPc(poly[0]),
    holes: poly.slice(1).map(ringFromPc),
  }));
}

/**
 * Other ways to put the same question when the library loses its way. It
 * does where lines at an angle nearly meet: an intersection it works out
 * falls a hair off the point meant, and a side no longer closes. Turning
 * everything first makes it work each one out afresh; failing that, rounding
 * brings the points that nearly meet together (a millimetre at the most).
 */
const RETRIES: ReadonlyArray<{ turn: number; round: number }> = [
  { turn: 0.61, round: 1e9 },
  { turn: 1.13, round: 1e9 },
  { turn: 0, round: 1e5 },
  { turn: 0.29, round: 1e5 },
  { turn: 0, round: 1e4 },
  { turn: 0.83, round: 1e4 },
  { turn: 0, round: 1e3 },
  { turn: 0.47, round: 1e3 },
];

function clipped(run: (ready: (p: PcPolygon) => PcPolygon) => PcMultiPolygon): MultiPolygon {
  try {
    return multiFromPc(run((p) => p));
  } catch (error) {
    for (const { turn, round } of RETRIES) {
      const [c, s] = [Math.cos(turn), Math.sin(turn)];
      const to = (v: number) => Math.round(v * round) / round;
      try {
        const made = multiFromPc(run((p) => p.map((ring) => ring.map(([x, y]) => [to(x) * c - to(y) * s, to(x) * s + to(y) * c] as [number, number]))));
        const back = (ring: Ring): Ring => ring.map(({ x, y }) => ({ x: Math.round((x * c + y * s) * 1e9) / 1e9, y: Math.round((y * c - x * s) * 1e9) / 1e9 }));
        return made.map((p) => ({ outer: back(p.outer), holes: p.holes.map(back) }));
      } catch {
        // The next way, then.
      }
    }
    throw error;
  }
}

export function union(polygons: readonly PolygonWithHoles[]): MultiPolygon {
  if (polygons.length === 0) return [];
  const [first, ...rest] = polygons.map(polygonToPc);
  return clipped((ready) => pc.union(ready(first), ...rest.map(ready)));
}

export function difference(subject: PolygonWithHoles, clips: readonly PolygonWithHoles[]): MultiPolygon {
  if (clips.length === 0) return [subject];
  return clipped((ready) => pc.difference(ready(polygonToPc(subject)), ...clips.map((c) => ready(polygonToPc(c)))));
}

export function intersection(a: PolygonWithHoles, b: PolygonWithHoles): MultiPolygon {
  return clipped((ready) => pc.intersection(ready(polygonToPc(a)), ready(polygonToPc(b))));
}

/** Signed area: positive for counterclockwise rings. */
export function ringSignedArea(ring: Ring): number {
  let sum = 0;
  for (let i = 0, n = ring.length; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}

export function polygonArea(polygon: PolygonWithHoles): number {
  let area = Math.abs(ringSignedArea(polygon.outer));
  for (const hole of polygon.holes) area -= Math.abs(ringSignedArea(hole));
  return area;
}

export function multiPolygonArea(mp: MultiPolygon): number {
  return mp.reduce((sum, polygon) => sum + polygonArea(polygon), 0);
}

export function pointInRing(ring: Ring, p: Point2): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if (a.y > p.y !== b.y > p.y) {
      const x = ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x;
      if (p.x < x) inside = !inside;
    }
  }
  return inside;
}

export function pointInPolygon(polygon: PolygonWithHoles, p: Point2): boolean {
  if (!pointInRing(polygon.outer, p)) return false;
  return !polygon.holes.some((hole) => pointInRing(hole, p));
}

function distanceToSegment(p: Point2, a: Point2, b: Point2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

export function distanceToRing(ring: Ring, p: Point2): number {
  let best = Infinity;
  for (let i = 0, n = ring.length; i < n; i++) {
    best = Math.min(best, distanceToSegment(p, ring[i], ring[(i + 1) % n]));
  }
  return best;
}

export function distanceToPolygonBoundary(polygon: PolygonWithHoles, p: Point2): number {
  let best = distanceToRing(polygon.outer, p);
  for (const hole of polygon.holes) best = Math.min(best, distanceToRing(hole, p));
  return best;
}

export function polygonBounds(polygon: PolygonWithHoles): Rect {
  return rectFromPoints(polygon.outer);
}

export function rectToPolygon(r: Rect): PolygonWithHoles {
  return {
    outer: [
      { x: r.minX, y: r.minY },
      { x: r.maxX, y: r.minY },
      { x: r.maxX, y: r.maxY },
      { x: r.minX, y: r.maxY },
    ],
    holes: [],
  };
}

/** Returns the rectangle when the polygon is an axis-aligned rectangle without holes. */
export function asAxisRect(polygon: PolygonWithHoles): Rect | null {
  if (polygon.holes.length > 0 || polygon.outer.length !== 4) return null;
  const r = rectFromPoints(polygon.outer);
  for (const p of polygon.outer) {
    const onX = Math.abs(p.x - r.minX) <= EPS || Math.abs(p.x - r.maxX) <= EPS;
    const onY = Math.abs(p.y - r.minY) <= EPS || Math.abs(p.y - r.maxY) <= EPS;
    if (!onX || !onY) return null;
  }
  return r;
}

/** Overlap area of two polygons, with a fast path for axis-aligned rectangles. */
export function overlapArea(a: PolygonWithHoles, b: PolygonWithHoles): number {
  const ba = polygonBounds(a);
  const bb = polygonBounds(b);
  const w = Math.min(ba.maxX, bb.maxX) - Math.max(ba.minX, bb.minX);
  const h = Math.min(ba.maxY, bb.maxY) - Math.max(ba.minY, bb.minY);
  if (w <= EPS || h <= EPS) return 0;
  const ra = asAxisRect(a);
  const rb = asAxisRect(b);
  if (ra && rb) return w * h;
  return multiPolygonArea(intersection(a, b));
}

/** Removes vertices lying on the straight line between their neighbours. */
export function simplifyRing(ring: Ring): Ring {
  if (ring.length <= 3) return ring;
  const out: Ring = [];
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const prev = ring[(i - 1 + n) % n];
    const cur = ring[i];
    const next = ring[(i + 1) % n];
    const cross = (cur.x - prev.x) * (next.y - cur.y) - (cur.y - prev.y) * (next.x - cur.x);
    if (Math.abs(cross) <= EPS * EPS) continue;
    // A wall ending on one that runs at an angle is up to a millimetre off its line.
    const slanted = Math.abs(next.x - prev.x) > 0.01 && Math.abs(next.y - prev.y) > 0.01;
    if (slanted && (cur.x - prev.x) * (next.x - cur.x) + (cur.y - prev.y) * (next.y - cur.y) > 0 && Math.abs(cross) / Math.hypot(next.x - prev.x, next.y - prev.y) <= 0.0015) continue;
    out.push(cur);
  }
  return out.length >= 3 ? out : ring;
}

/**
 * A point well inside the polygon, suitable for labels and room seeds.
 * Samples centroid and scanline candidates and keeps the one furthest from
 * the boundary; or, given `near`, the one nearest it of those at least
 * `enough` from the boundary (else the furthest).
 */
export function interiorPoint(polygon: PolygonWithHoles, near?: { point: Point2; enough: number }): Point2 {
  const bounds = polygonBounds(polygon);
  const candidates: Point2[] = [
    { x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2 },
    ringCentroid(polygon.outer),
  ];
  const lines = 15;
  for (let i = 1; i <= lines; i++) {
    const y = bounds.minY + ((bounds.maxY - bounds.minY) * i) / (lines + 1);
    const xs = scanlineCrossings(polygon, y);
    for (let k = 0; k + 1 < xs.length; k += 2) candidates.push({ x: (xs[k] + xs[k + 1]) / 2, y });
  }
  let best: Point2 | null = null;
  let bestScore = -Infinity;
  for (const c of candidates) {
    if (!pointInPolygon(polygon, c)) continue;
    const clearance = distanceToPolygonBoundary(polygon, c);
    const score = near ? Math.min(clearance, near.enough) - (clearance >= near.enough ? Math.hypot(c.x - near.point.x, c.y - near.point.y) * 1e-3 : 0) : clearance;
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best ?? candidates[0];
}

function ringCentroid(ring: Ring): Point2 {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0, n = ring.length; i < n; i++) {
    const p = ring[i];
    const q = ring[(i + 1) % n];
    const f = p.x * q.y - q.x * p.y;
    a += f;
    cx += (p.x + q.x) * f;
    cy += (p.y + q.y) * f;
  }
  if (Math.abs(a) <= EPS * EPS) return ring[0] ?? { x: 0, y: 0 };
  return { x: cx / (3 * a), y: cy / (3 * a) };
}

function scanlineCrossings(polygon: PolygonWithHoles, y: number): number[] {
  const xs: number[] = [];
  for (const ring of [polygon.outer, ...polygon.holes]) {
    for (let i = 0, n = ring.length; i < n; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % n];
      if (a.y > y !== b.y > y) xs.push(a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y));
    }
  }
  return xs.sort((p, q) => p - q);
}
