import { pointInRing, type Ring } from "@/domain/geometry/polygons";

/**
 * The convex parts whose hipped roofs, laid over one another, make the hipped
 * roof of a house with walls at an angle. Where the outline turns in, the
 * house is cut along each of the two walls there in turn:
 *
 *     ┌─────────┐        the part in front of one wall, and the part in
 *     │   ┌─────┘   ──►  front of the other: they overlap, and the higher
 *     │   │              roof shows, which draws the valley between them
 *     └───┘
 *
 * It's what `maximalRects` does for right angles, for any outline.
 */
export function convexParts(outline: Ring): Ring[] {
  const done: Ring[] = [];
  const queue: Ring[] = [outline];
  for (let guard = 0; queue.length && guard < 400; guard++) {
    const ring = queue.pop()!;
    const at = inwardCorner(ring);
    if (at < 0) {
      if (!done.some((d) => sameRing(d, ring))) done.push(ring);
      continue;
    }
    const n = ring.length;
    const before = [ring[(at - 1 + n) % n], ring[at]] as const;
    const after = [ring[at], ring[(at + 1) % n]] as const;
    // In front of either wall, and whatever lies behind both.
    for (const [p, q] of [before, after]) queue.push(...cut(ring, p, q));
    for (const piece of cut(ring, before[1], before[0])) queue.push(...cut(piece, after[1], after[0]));
  }
  return done.filter((r, i) => !done.some((o, j) => j !== i && r.every((p) => pointInRing(o, p) || onRing(o, p)) && (j < i || !o.every((p) => pointInRing(r, p) || onRing(r, p)))));
}

type P = Ring[number];
const cross = (a: P, b: P, c: P) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
const TINY = 1e-6;

function inwardCorner(ring: Ring): number {
  const n = ring.length;
  return ring.findIndex((b, i) => {
    const [a, c] = [ring[(i - 1 + n) % n], ring[(i + 1) % n]];
    return cross(a, b, c) < -TINY * Math.hypot(b.x - a.x, b.y - a.y) * 10;
  });
}

const near = (a: P, b: P) => Math.hypot(a.x - b.x, a.y - b.y) < 1e-4;
const sameRing = (a: Ring, b: Ring) => a.length === b.length && a.every((p) => b.some((q) => near(p, q)));
const onRing = (ring: Ring, p: P) => ring.some((a, i) => {
  const b = ring[(i + 1) % ring.length];
  const l = Math.hypot(b.x - a.x, b.y - a.y);
  const t = ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / (l * l);
  return Math.abs(cross(a, b, p)) / l < 1e-4 && t > -1e-4 && t < 1 + 1e-4;
});

/** The parts of a ring to the left of the line p→q: where the line crosses it more than once, there can be several. */
function cut(ring: Ring, p: P, q: P): Ring[] {
  const l = Math.hypot(q.x - p.x, q.y - p.y);
  const side = (r: P) => cross(p, q, r) / l;
  const along = (r: P) => ((r.x - p.x) * (q.x - p.x) + (r.y - p.y) * (q.y - p.y)) / l;
  // The ring's corners, with one wherever it crosses the line.
  const points: Array<{ p: P; s: number }> = [];
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length];
    const [sa, sb] = [side(a), side(b)].map((s) => (Math.abs(s) < 1e-5 ? 0 : s));
    points.push({ p: a, s: sa });
    if (sa * sb < 0) points.push({ p: { x: a.x + ((b.x - a.x) * sa) / (sa - sb), y: a.y + ((b.y - a.y) * sa) / (sa - sb) }, s: 0 });
  });
  if (points.every((x) => x.s >= 0)) return [ring];
  // Runs to the left of the line, each from where it leaves the line to where it comes back.
  const n = points.length;
  const runs: P[][] = [];
  for (let i = 0; i < n; i++) {
    if (points[i].s !== 0 || points[(i + 1) % n].s <= 0) continue;
    const run = [points[i].p];
    let k = (i + 1) % n;
    for (; points[k].s > 0; k = (k + 1) % n) run.push(points[k].p);
    run.push(points[k].p);
    runs.push(run);
  }
  // Along the line, crossings pair off in order: each pair closes over inside of the ring.
  const ends = runs.flatMap((run, i) => [{ t: along(run[0]), run: i, start: true }, { t: along(run[run.length - 1]), run: i, start: false }]).sort((a, b) => a.t - b.t);
  const next = new Map<number, number>();
  for (let i = 0; i + 1 < ends.length; i += 2) {
    const [a, b] = [ends[i], ends[i + 1]];
    const [end, start] = a.start ? [b, a] : [a, b];
    if (end.start || !start.start) return [ring];
    next.set(end.run, start.run);
  }
  const out: Ring[] = [];
  const used = new Set<number>();
  for (let i = 0; i < runs.length; i++) {
    if (used.has(i)) continue;
    const loop: Ring = [];
    for (let k = i; !used.has(k); k = next.get(k)!) {
      used.add(k);
      loop.push(...runs[k]);
    }
    const clean = loop.filter((a, k) => !near(a, loop[(k + 1) % loop.length]));
    const bent = clean.filter((b, k) => Math.abs(cross(clean[(k - 1 + clean.length) % clean.length], b, clean[(k + 1) % clean.length])) > 1e-5);
    if (bent.length >= 3) out.push(bent);
  }
  return out;
}

