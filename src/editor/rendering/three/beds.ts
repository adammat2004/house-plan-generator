import * as THREE from "three";
import { OPPOSITE_SIDE } from "@/domain/geometry/outline";
import { difference, distanceToPolygonBoundary, intersection, pointInPolygon, polygonArea, rectToPolygon, type MultiPolygon, type PolygonWithHoles } from "@/domain/geometry/polygons";
import type { Rect } from "@/domain/geometry/vector";
import { plotEdge, shapeOnPlan, toPlan, toPlot } from "@/domain/exterior/plotLay";
import type { Garden } from "../scene/garden";
import { random } from "./materialTextures";

/**
 * Flower beds: a border in a wandering line along the garden's back and side
 * hedges, and a bed at the foot of the house's front. Like the grass they
 * dress the 3D view only; the plan's garden doesn't know about them.
 */

const BORDER = 1.15;
const FRONT_BED = 0.95;
/** Bare lawn left between a bed and the path or terrace. */
const CLEAR = 0.12;

const grown = (r: Rect, by: number): Rect => ({ minX: r.minX - by, maxX: r.maxX + by, minY: r.minY - by, maxY: r.maxY + by });

/** Where the beds are. `built` is what stands in the garden that it doesn't know of: extensions, porches. */
export function gardenBeds(site: Garden, built: readonly Rect[]): MultiPolygon {
  const { rear, lawn, lay } = site;
  // The border goes by the plot, which may lie turned; the bed in front goes by the house.
  const { plot } = lay;
  const street = OPPOSITE_SIDE[lay.rear];
  const garden = plotEdge(lay.garden, lay.rear);
  const front = OPPOSITE_SIDE[rear];
  const beds: PolygonWithHoles[] = [];
  const upright = rear === "north" || rear === "south";
  const middle = { x: (plot.minX + plot.maxX) / 2, y: (plot.minY + plot.maxY) / 2 };

  // The border: everything outside a wavering line in from the hedges, open to the street.
  const ring: Array<{ x: number; y: number }> = [];
  const wander = (t: number) => BORDER + 0.7 + Math.sin(t * 0.9) * 0.28 + Math.sin(t * 2.1 + 1) * 0.12;
  const corners = [
    { x: plot.minX, y: plot.minY },
    { x: plot.maxX, y: plot.minY },
    { x: plot.maxX, y: plot.maxY },
    { x: plot.minX, y: plot.maxY },
  ];
  const sides = ["south", "east", "north", "west"] as const;
  corners.forEach((a, i) => {
    const b = corners[(i + 1) % 4];
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const [dx, dy] = [(b.x - a.x) / length, (b.y - a.y) / length];
    const open = sides[i] === street;
    for (let s = open ? -1 : BORDER + 0.7; s < length - (open ? -1 : BORDER + 0.7); s += 0.35) {
      const inset = open ? -1 : wander(s + i * 5);
      ring.push(toPlan(lay, { x: a.x + dx * s - dy * inset, y: a.y + dy * s + dx * inset }));
    }
  });
  // Only on the garden's half: the front stays open lawn.
  const half: Rect = { ...plot };
  if (garden === "north") half.minY = middle.y;
  else if (garden === "south") half.maxY = middle.y;
  else if (garden === "east") half.minX = middle.x;
  else half.maxX = middle.x;
  for (const piece of difference(shapeOnPlan(lay, half), [{ outer: ring, holes: [] }])) beds.push(piece);

  // Along the front of the house, just past the gravel.
  const out = front === "north" || front === "east" ? 1 : -1;
  for (const { outer } of site.apron.slice(0, 1)) {
    outer.forEach((a, i) => {
      const b = outer[(i + 1) % outer.length];
      const faces = upright ? Math.abs(a.y - b.y) < 0.01 : Math.abs(a.x - b.x) < 0.01;
      const [lo, hi] = upright ? [Math.min(a.x, b.x), Math.max(a.x, b.x)] : [Math.min(a.y, b.y), Math.max(a.y, b.y)];
      if (!faces || hi - lo < 1.6) return;
      const at = upright ? a.y : a.x;
      const [n, f] = [at, at + out * FRONT_BED].sort((p, q) => p - q);
      const bed = upright ? { minX: lo + 0.3, maxX: hi - 0.3, minY: n, maxY: f } : { minX: n, maxX: f, minY: lo + 0.3, maxY: hi - 0.3 };
      beds.push(rectToPolygon(bed));
    });
  }

  // On the lawn, and clear of whatever is paved or built.
  const clear = [...site.path, ...site.terrace].map((p) => {
    const xs = p.outer.map((v) => v.x);
    const ys = p.outer.map((v) => v.y);
    return rectToPolygon(grown({ minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) }, CLEAR));
  });
  const keep = built.map((r) => rectToPolygon(grown(r, 0.35)));
  return beds
    .flatMap((bed) => lawn.flatMap((l) => intersection(bed, l)))
    .flatMap((bed) => difference(bed, [...clear, ...keep]))
    .filter((bed) => polygonArea(bed) > 0.5);
}

export type BedPlant = "shrub" | "flower" | "grasses";
export interface BedSpot {
  kind: BedPlant;
  x: number;
  y: number;
  /** Radius of a shrub, height of the rest, m. */
  size: number;
  /** Which of the plant's colours. */
  tone: number;
}

const SPOT_LIMIT = 620;

/** What grows where: shrubs at the back and spaced apart, drifts of flowers and grasses filling in before them. */
export function plantBeds(beds: MultiPolygon, site: Garden): BedSpot[] {
  const rnd = random(811);
  const spots: BedSpot[] = [];
  const area = beds.reduce((sum, b) => sum + polygonArea(b), 0);
  // Sparser on a big plot, so its beds cost no more than a small one's.
  const step = Math.max(0.3, Math.sqrt(area / SPOT_LIMIT));
  const { plot } = site.lay;
  const hedge = (px: number, py: number) => {
    const { x, y } = toPlot(site.lay, { x: px, y: py });
    return Math.min(x - plot.minX, plot.maxX - x, y - plot.minY, plot.maxY - y);
  };
  const roomFor = (x: number, y: number, r: number) => spots.every((s) => s.kind !== "shrub" || Math.hypot(s.x - x, s.y - y) > (s.size + r) * 0.8);
  const each = (gap: number, visit: (x: number, y: number, edge: number, atHedge: boolean) => void) => {
    for (const bed of beds) {
      const xs = bed.outer.map((p) => p.x);
      const ys = bed.outer.map((p) => p.y);
      for (let x = Math.min(...xs); x < Math.max(...xs); x += gap)
        for (let y = Math.min(...ys); y < Math.max(...ys); y += gap) {
          const p = { x: x + rnd() * gap, y: y + rnd() * gap };
          if (pointInPolygon(bed, p)) visit(p.x, p.y, distanceToPolygonBoundary(bed, p), hedge(p.x, p.y) < 1.5);
        }
    }
  };
  each(Math.max(0.6, step * 2), (x, y, edge, atHedge) => {
    if (rnd() < 0.42) return;
    const size = atHedge ? 0.32 + rnd() * 0.26 : 0.2 + rnd() * 0.12;
    if (edge > size * 0.55 && roomFor(x, y, size)) spots.push({ kind: "shrub", x, y, size, tone: Math.floor(rnd() * 4) });
  });
  each(step, (x, y, edge) => {
    if (edge < 0.1 || !roomFor(x, y, 0.08)) return;
    // In drifts: neighbours tend to be the same plant.
    const drift = Math.sin(x * 1.3 + 2) + Math.sin(y * 1.1 + x * 0.6) + (rnd() - 0.5) * 0.7;
    const grasses = drift > 1.05;
    spots.push({ kind: grasses ? "grasses" : "flower", x, y, size: grasses ? 0.45 + rnd() * 0.25 : 0.24 + rnd() * 0.18, tone: Math.abs(Math.floor(drift * 1.6)) % 4 });
  });
  return spots;
}

type Strips = { position: number[]; normal: number[]; color: number[]; index: number[] };
const strips = (): Strips => ({ position: [], normal: [], color: [], index: [] });
function built(s: Strips): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(s.position, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(s.normal, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(s.color, 3));
  g.setIndex(s.index);
  return g;
}

/** A blade from the middle of a plant, arching out: three points of width, then a tip. */
function blade(s: Strips, a: number, from: number, height: number, reach: number, width: number, shade: number) {
  const base = s.position.length / 3;
  const [c, d] = [Math.cos(a), Math.sin(a)];
  for (const [t, w] of [[0, 0.6], [0.45, 1], [0.8, 0.6], [1, 0]]) {
    const out = from + reach * t * t;
    const y = height * Math.sin(t * 1.75) * 0.99;
    for (const side of w ? [-1, 1] : [0]) {
      s.position.push(c * out - d * width * w * side, y, d * out + c * width * w * side);
      s.normal.push(c * 0.4, 0.86, d * 0.4);
      const k = shade * (0.45 + 0.65 * t);
      s.color.push(k, k, k);
    }
  }
  for (const [p, q, r] of [[0, 1, 2], [2, 1, 3], [2, 3, 4], [4, 3, 5], [4, 5, 6]]) s.index.push(base + p, base + q, base + r);
}

/** An arching clump of ornamental grass, 1 high. */
export function grassesGeometry(): THREE.BufferGeometry {
  const rnd = random(823);
  const s = strips();
  for (let i = 0; i < 44; i++) blade(s, rnd() * 6.3, rnd() * 0.08, 0.6 + rnd() * 0.42, 0.25 + rnd() * 0.5, 0.009 + rnd() * 0.006, 0.8 + rnd() * 0.4);
  return built(s);
}

/** A flowering plant 1 high: its leaves, and its flowers apart so they take a colour of their own. */
export function flowerGeometry(): { green: THREE.BufferGeometry; heads: THREE.BufferGeometry } {
  const rnd = random(829);
  const green = strips();
  const heads = strips();
  for (let i = 0; i < 34; i++) blade(green, rnd() * 6.3, rnd() * 0.12, 0.3 + rnd() * 0.4, 0.15 + rnd() * 0.38, 0.028 + rnd() * 0.02, 0.75 + rnd() * 0.4);
  for (let i = 0; i < 15; i++) {
    const a = rnd() * 6.3;
    const out = Math.sqrt(rnd()) * 0.4;
    const y = 0.68 + rnd() * 0.32 - out * 0.35;
    const [x, z] = [Math.cos(a) * out, Math.sin(a) * out];
    // Its stem.
    const base = green.position.length / 3;
    green.position.push(x * 0.3 - 0.008, 0, z * 0.3, x * 0.3 + 0.008, 0, z * 0.3, x, y, z);
    for (let k = 0; k < 3; k++) {
      green.normal.push(0, 1, 0);
      green.color.push(0.7, 0.7, 0.7);
    }
    green.index.push(base, base + 1, base + 2);
    // Petals round a middle, tipped outwards.
    const tilt = new THREE.Vector3(Math.cos(a) * 0.45, 1, Math.sin(a) * 0.45).normalize();
    const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), tilt);
    const r = 0.075 + rnd() * 0.045;
    const start = heads.position.length / 3;
    const v = new THREE.Vector3();
    const petals = 10;
    for (let k = -1; k < petals; k++) {
      const wide = k < 0 ? 0 : k % 2 ? r * 0.55 : r;
      v.set(Math.cos((k / petals) * Math.PI * 2) * wide, k < 0 ? 0 : 0.022, Math.sin((k / petals) * Math.PI * 2) * wide).applyQuaternion(turn);
      heads.position.push(x + v.x, y + v.y, z + v.z);
      heads.normal.push(tilt.x, tilt.y, tilt.z);
      const shade = k < 0 ? 0.55 : 1;
      heads.color.push(shade, shade, shade);
      if (k >= 0) heads.index.push(start, start + 1 + ((k + 1) % petals), start + 1 + k);
    }
  }
  return { green: built(green), heads: built(heads) };
}
