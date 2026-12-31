import { normalizeRing } from "./outline";
import { ringSignedArea } from "./polygons";
import type { Point2 } from "../plan/types";

/** Drawing a house's outside, corner by corner: where a corner goes, and what moves with it. Plan metres, y up. */

/** Walls near one of these directions are drawn exactly in it. */
const STEP = Math.PI / 4;
const NEAR_ANGLE = (6 * Math.PI) / 180;
const GRID = 0.1;

const round = (v: number) => Math.round(v * 1000) / 1000 + 0;
const toGrid = (v: number) => round(Math.round(v / GRID) * GRID);
const distance = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y);

export interface Snapped {
  point: Point2;
  /** The click finishes the outline. */
  closes: boolean;
  /** Corners the new one lines up with. */
  guides: Point2[];
}

/**
 * Where the next corner goes for a pointer at `at`: the first corner, to
 * finish; along a straight wall or a 45° one when nearly so; square to the
 * last wall; level with a corner already drawn. `reach` is how near counts,
 * in metres. `free` turns all but finishing off, and `length` is a typed one.
 */
export function nextCorner(points: readonly Point2[], at: Point2, reach: number, options: { free?: boolean; length?: number | null; grid?: number | null } = {}): Snapped {
  const step = options.grid === undefined ? GRID : options.grid;
  const toGrid = (v: number) => (step ? round(Math.round(v / step) * step) : round(v));
  const last = points[points.length - 1];
  const length = options.length && options.length > 0 ? options.length : null;
  if (!last) return { point: { x: toGrid(at.x), y: toGrid(at.y) }, closes: false, guides: [] };
  if (points.length >= 3 && !length && distance(at, points[0]) <= reach * 1.6) return { point: points[0], closes: true, guides: [] };
  const angle = Math.atan2(at.y - last.y, at.x - last.x);
  const from = (a: number, l: number) => ({ x: round(last.x + Math.cos(a) * l), y: round(last.y + Math.sin(a) * l) });
  if (options.free) return { point: length ? from(angle, length) : { x: round(at.x), y: round(at.y) }, closes: false, guides: [] };

  const directions = Array.from({ length: 8 }, (_, i) => i * STEP);
  const before = points[points.length - 2];
  if (before) {
    const along = Math.atan2(last.y - before.y, last.x - before.x);
    directions.push(along + Math.PI / 2, along - Math.PI / 2);
  }
  const off = (d: number) => Math.abs(Math.atan2(Math.sin(angle - d), Math.cos(angle - d)));
  const direction = directions.reduce<number | null>((best, d) => (off(d) < NEAR_ANGLE && (best === null || off(d) < off(best)) ? d : best), null);
  const others = points.slice(0, -1);
  if (direction === null) {
    if (length) return { point: from(angle, length), closes: false, guides: [] };
    return level({ x: toGrid(at.x), y: toGrid(at.y) }, at, others, reach);
  }
  const u = { x: round(Math.cos(direction) * 1e6) / 1e6, y: round(Math.sin(direction) * 1e6) / 1e6 };
  const on = (l: number) => ({ x: round(last.x + Math.cos(direction) * l), y: round(last.y + Math.sin(direction) * l) });
  if (length) return { point: on(length), closes: false, guides: [] };
  const l = Math.max(0, (at.x - last.x) * u.x + (at.y - last.y) * u.y);
  // Stop level with a corner already drawn, where the wall passes one.
  const stops = others
    .flatMap((p) => [
      ...(Math.abs(u.x) > 0.1 ? [{ p, l: (p.x - last.x) / u.x }] : []),
      ...(Math.abs(u.y) > 0.1 ? [{ p, l: (p.y - last.y) / u.y }] : []),
    ])
    .filter((s) => s.l > 0.05 && Math.abs(s.l - l) <= reach)
    .sort((a, b) => Math.abs(a.l - l) - Math.abs(b.l - l));
  if (stops.length) return { point: on(stops[0].l), closes: false, guides: [stops[0].p] };
  return { point: on(toGrid(l)), closes: false, guides: [] };
}

/** `point`, moved level with any corner near enough to line up with. */
function level(point: Point2, at: Point2, others: readonly Point2[], reach: number): Snapped {
  const nearest = (axis: "x" | "y") => others.filter((p) => Math.abs(p[axis] - at[axis]) <= reach).sort((a, b) => Math.abs(a[axis] - at[axis]) - Math.abs(b[axis] - at[axis]))[0];
  const [x, y] = [nearest("x"), nearest("y")];
  return { point: { x: x ? x.x : point.x, y: y ? y.y : point.y }, closes: false, guides: [x, y].filter((p): p is Point2 => !!p) };
}

/** Where a corner of a finished outline goes when it's dragged to `at`. */
export function movedCorner(ring: readonly Point2[], index: number, at: Point2, reach: number, free = false): Snapped {
  if (free) return { point: { x: round(at.x), y: round(at.y) }, closes: false, guides: [] };
  return level({ x: toGrid(at.x), y: toGrid(at.y) }, at, ring.filter((_, i) => i !== index), reach);
}

export const withCorner = (ring: readonly Point2[], index: number, point: Point2): Point2[] => ring.map((p, i) => (i === index ? point : p));

/** The outline with a wall made a given length, by moving the end of it, and with it the next wall where that is square to this one. */
export function withLength(ring: readonly Point2[], index: number, length: number): Point2[] {
  const n = ring.length;
  const [a, b, c] = [ring[index], ring[(index + 1) % n], ring[(index + 2) % n]];
  const now = distance(a, b);
  const by = { x: ((b.x - a.x) / now) * (length - now), y: ((b.y - a.y) / now) * (length - now) };
  const square = n > 3 && Math.abs((b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y)) < 0.01 * now * distance(b, c);
  return ring.map((p, i) => (i === (index + 1) % n || (square && i === (index + 2) % n) ? { x: round(p.x + by.x), y: round(p.y + by.y) } : p));
}

/** The outline made this wide and deep over all. */
export function resized(ring: readonly Point2[], size: { width?: number; depth?: number }): Point2[] {
  const box = boxOf(ring);
  const [kx, ky] = [size.width ? size.width / (box.maxX - box.minX) : 1, size.depth ? size.depth / (box.maxY - box.minY) : 1];
  return ring.map((p) => ({ x: round(box.minX + (p.x - box.minX) * kx), y: round(box.minY + (p.y - box.minY) * ky) }));
}

export function boxOf(points: readonly Point2[]) {
  const [xs, ys] = [points.map((p) => p.x), points.map((p) => p.y)];
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
}

/** A drawn outline, tidied: counterclockwise, with corners in the middle of straight walls left out. */
export const finished = (points: readonly Point2[]): Point2[] => normalizeRing(points);

export const areaOf = (ring: readonly Point2[]) => Math.abs(ringSignedArea([...ring]));

/** Shapes to start from, for changing by hand. Metres, the street at the bottom. */
export const STARTING_SHAPES: ReadonlyArray<{ id: string; label: string; outline: Point2[] }> = [
  { id: "rectangle", label: "Rectangle", outline: at("0,0 14,0 14,9 0,9") },
  { id: "L", label: "L-shape", outline: at("0,0 15,0 15,8 7,8 7,14 0,14") },
  { id: "U", label: "U-shape", outline: at("0,0 20,0 20,14 13,14 13,7 7,7 7,14 0,14") },
  { id: "T", label: "T-shape", outline: at("6,0 13,0 13,7 19,7 19,14 0,14 0,7 6,7") },
  { id: "angled", label: "Angled wing", outline: at("0,0 13,0 20.8,7.8 15.2,13.4 10,8.2 0,8.2") },
  { id: "splayed", label: "Splayed", outline: at("0,3.5 7,0 15,0 22,3.5 19,12 14.2,9 7.8,9 3,12") },
  { id: "hexagon", label: "Hexagon", outline: at("4,0 13,0 17.5,7 13,14 4,14 -0.5,7") },
  { id: "octagon", label: "Octagon", outline: at("5,0 13,0 18,5 18,12 13,17 5,17 0,12 0,5") },
];

function at(text: string): Point2[] {
  return text.split(" ").map((pair) => {
    const [x, y] = pair.split(",").map(Number);
    return { x, y };
  });
}
