import { EPS, roundToPrecision } from "./numeric";
import { isAngled, normalizeRing, outlineEdges } from "./outline";
import { overlapArea, pointInRing, rectToPolygon, type Ring } from "./polygons";
import type { Point2 } from "../plan/types";

/**
 * A right-angled stand-in for an outline with walls at an angle, for the
 * planners, which lay rooms out in rectangles: the same house drawn on a
 * coarse grid, its slanting walls as a few steps.
 *
 *        ╱╲                 ┌──┐
 *      ╱    ╲             ┌─┘  └─┐
 *     │      │    ──►     │      │
 *     └──────┘            └──────┘
 *
 * The real outline is put back when the walls are drawn (layoutEmitter):
 * rooms along a slanting wall lose or gain the corners the steps got wrong.
 */

/** About how far apart the steps along a slanting wall are, m: finer follows it closer, coarser leaves simpler wings to lay rooms out in. */
const STEPS = [3, 4.8, 8] as const;
/** Grid lines nearer than this to another add steps too small to matter, m. */
const NEAR = 0.9;
/** A grid square counts as house when at least this much of it is. */
const MOSTLY = 0.45;

/** The stand-ins worth planning on, the closest first; an outline with only right angles stands for itself. */
export function steppedRings(ring: Ring): Ring[] {
  if (!isAngled(ring)) return [ring];
  const out: Ring[] = [];
  for (const step of STEPS) {
    const s = steppedRing(ring, step);
    if (s && !out.some((o) => JSON.stringify(o) === JSON.stringify(s))) out.push(s);
  }
  return out;
}

export function steppedRing(ring: Ring, step: number = STEPS[0]): Ring | null {
  if (!isAngled(ring)) return ring;
  const edges = outlineEdges(ring);
  const fixed = { x: edges.filter((e) => !e.oblique && !e.horizontal).map((e) => e.line), y: edges.filter((e) => !e.oblique && e.horizontal).map((e) => e.line) };
  const lines = (axis: "x" | "y"): number[] => {
    const out = [...new Set(fixed[axis])];
    const add = (v: number) => {
      if (out.every((o) => Math.abs(o - v) >= NEAR)) out.push(roundToPrecision(v));
    };
    const all = ring.map((p) => p[axis]);
    add(Math.min(...all));
    add(Math.max(...all));
    for (const e of edges) {
      if (!e.oblique) continue;
      add(e.start[axis]);
      add(e.end[axis]);
    }
    for (const e of edges) {
      if (!e.oblique) continue;
      const n = Math.max(1, Math.round(Math.min(Math.abs(e.end.x - e.start.x), Math.abs(e.end.y - e.start.y)) / step));
      for (let i = 1; i < n; i++) add(e.start[axis] + ((e.end[axis] - e.start[axis]) * i) / n);
    }
    return out.sort((a, b) => a - b);
  };
  const xs = lines("x");
  const ys = lines("y");
  const [nx, ny] = [xs.length - 1, ys.length - 1];
  if (nx < 1 || ny < 1) return null;
  const house = { outer: ring, holes: [] };
  const on: boolean[] = [];
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const cell = { minX: xs[i], maxX: xs[i + 1], minY: ys[j], maxY: ys[j + 1] };
      on.push(overlapArea(rectToPolygon(cell), house) >= (cell.maxX - cell.minX) * (cell.maxY - cell.minY) * MOSTLY);
    }
  }
  const at = (i: number, j: number) => i >= 0 && i < nx && j >= 0 && j < ny && on[j * nx + i];
  // Squares touching only at a corner aren't joined: fill one of the other two, whichever is more house.
  for (let again = true; again; ) {
    again = false;
    for (let j = 0; j + 1 < ny; j++) {
      for (let i = 0; i + 1 < nx; i++) {
        const [a, b, c, d] = [at(i, j), at(i + 1, j), at(i, j + 1), at(i + 1, j + 1)];
        if (a === d && b === c && a !== b) {
          on[a ? j * nx + i + 1 : j * nx + i] = true;
          again = true;
        }
      }
    }
  }
  // The biggest joined piece, and its boundary.
  const seen = new Set<number>();
  let best: number[] = [];
  on.forEach((v, k) => {
    if (!v || seen.has(k)) return;
    const piece = [k];
    seen.add(k);
    for (let n = 0; n < piece.length; n++) {
      const [i, j] = [piece[n] % nx, Math.floor(piece[n] / nx)];
      for (const [a, b] of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]]) {
        const q = b * nx + a;
        if (at(a, b) && !seen.has(q)) {
          seen.add(q);
          piece.push(q);
        }
      }
    }
    if (piece.length > best.length) best = piece;
  });
  const kept = new Set(best);
  const next = new Map<string, Point2>();
  const key = (p: Point2) => `${p.x},${p.y}`;
  const has = (i: number, j: number) => i >= 0 && i < nx && j >= 0 && j < ny && kept.has(j * nx + i);
  for (const k of best) {
    const [i, j] = [k % nx, Math.floor(k / nx)];
    const [a, b, c, d] = [{ x: xs[i], y: ys[j] }, { x: xs[i + 1], y: ys[j] }, { x: xs[i + 1], y: ys[j + 1] }, { x: xs[i], y: ys[j + 1] }];
    if (!has(i, j - 1)) next.set(key(a), b);
    if (!has(i + 1, j)) next.set(key(b), c);
    if (!has(i, j + 1)) next.set(key(c), d);
    if (!has(i - 1, j)) next.set(key(d), a);
  }
  if (!next.size) return null;
  const start = [...next.values()].reduce((m, p) => (p.y < m.y - EPS || (Math.abs(p.y - m.y) <= EPS && p.x < m.x) ? p : m));
  const out: Ring = [start];
  for (let p = next.get(key(start))!; key(p) !== key(start); p = next.get(key(p))!) {
    out.push(p);
    if (out.length > next.size) return null;
  }
  // A hole in the middle leaves edges over: no such house.
  if (out.length !== next.size) return null;
  return normalizeRing(out);
}

/** The parts of a horizontal or vertical line between `lo` and `hi` that are inside the ring. */
export function insideSpans(ring: Ring, horizontal: boolean, line: number, lo: number, hi: number): Array<[number, number]> {
  const cuts = [lo, hi];
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i];
    const q = ring[(i + 1) % ring.length];
    const [pa, pc, qa, qc] = horizontal ? [p.x, p.y, q.x, q.y] : [p.y, p.x, q.y, q.x];
    if (Math.abs(pc - line) <= EPS) cuts.push(pa);
    if ((pc < line) !== (qc < line)) cuts.push(pa + ((line - pc) / (qc - pc)) * (qa - pa));
  }
  const sorted = [...new Set(cuts.map((v) => roundToPrecision(v)))].filter((v) => v >= lo - EPS && v <= hi + EPS).sort((a, b) => a - b);
  const out: Array<[number, number]> = [];
  for (let i = 0; i + 1 < sorted.length; i++) {
    const mid = (sorted[i] + sorted[i + 1]) / 2;
    if (!pointInRing(ring, horizontal ? { x: mid, y: line } : { x: line, y: mid })) continue;
    const last = out[out.length - 1];
    if (last && Math.abs(last[1] - sorted[i]) <= EPS) last[1] = sorted[i + 1];
    else out.push([sorted[i], sorted[i + 1]]);
  }
  return out;
}

