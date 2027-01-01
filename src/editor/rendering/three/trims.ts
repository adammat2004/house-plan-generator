import { isAngled } from "@/domain/geometry/outline";
import { pointInRing, type Ring } from "@/domain/geometry/polygons";
import type { Appearance } from "@/domain/project/schema";
import type { Point2, WallFinish } from "@/domain/plan/types";
import type { Box, HouseModel, Storey } from "./houseModel";
import { roofSurfaces, type P3, type RoofPiece } from "./roofModel";

/**
 * What makes a style look built and not just coloured in: the oak frame of a
 * half-timbered wall and the posts of a Japanese one, the stone corners,
 * bands and cornice of a classical house and the balustrade on its roof, and
 * rafters under deep eaves. All read off the house's own pieces, so they
 * follow every edit. Plain data; the three.js adapter draws them as one mesh
 * a material. Clicks go through them to the house.
 */

export interface Trim {
  /** Pale stone or plaster, dark oak, or timber as it comes. */
  of: "stone" | "oak" | "timber";
  center: Point2;
  z0: number;
  length: number;
  depth: number;
  height: number;
  /** Along the plan, as a box's. */
  angle: number;
  /** Leaning over in its own plane, radians: a brace, or a board up a gable. */
  lean?: number;
  /** A turned baluster. */
  round?: true;
}

const framed = (finish: WallFinish) => finish === "half_timbered" || finish === "plaster_posts";
/** How wide the timbers are, how far apart at most, and how proud of the wall they stand, m. */
const FRAME = { half_timbered: { post: 0.13, rail: 0.14, gap: 0.62, proud: 0.03 }, plaster_posts: { post: 0.1, rail: 0.08, gap: 0.95, proud: 0.025 } } as const;

const along = (center: Point2, angle: number, s: number): Point2 => ({ x: center.x + Math.cos(angle) * s, y: center.y + Math.sin(angle) * s });

/** The timbers over one piece of wall: a post at each end and between, and a rail along its top and foot. */
function frameOver(box: Box, finish: keyof typeof FRAME, out: Trim[]) {
  const o = box.outward!;
  const { post, rail, gap, proud } = FRAME[finish];
  const face = { x: box.center.x + o.x * (box.depth / 2), y: box.center.y + o.y * (box.depth / 2) };
  const put = (s: number, z0: number, length: number, height: number, stand: number = proud, lean?: number) => {
    const at = along(face, box.angle, s);
    out.push({ of: "oak", center: { x: at.x + o.x * (stand / 2 - 0.01), y: at.y + o.y * (stand / 2 - 0.01) }, z0, length, depth: stand + 0.02, height, angle: box.angle, ...(lean ? { lean } : {}) });
  };
  const { length, height, z0 } = box;
  if (length < 0.05 || height < 0.05) return;
  // Rails stand a hair prouder, so nothing flickers where they cross the posts.
  put(0, z0 + height - Math.min(rail, height), length, Math.min(rail, height), proud + 0.004);
  if (height > rail * 2.5) put(0, z0, length, rail, proud + 0.004);
  if (height < 0.3) return;
  const clear = length - post;
  const n = Math.max(1, Math.ceil(clear / gap));
  for (let i = 0; i <= n; i++) if (clear > 0) put(-clear / 2 + (clear * i) / n, z0, post, height);
  if (height > 1.8) {
    if (finish === "plaster_posts") put(0, z0 + 2.05, length, 0.07, proud + 0.002);
    else {
      put(0, z0 + height * 0.52, length, rail * 0.9, proud + 0.002);
      // A brace across the lower panels at each end of a long stretch.
      const bay = clear / n;
      const rise = height * 0.52 - rail;
      if (length > 1.6)
        for (const side of [-1, 1]) {
          const long = Math.hypot(bay, rise) - post;
          put(side * (clear / 2 - bay / 2), z0 + rail + rise / 2 - post / 2, long, post * 0.85, proud - 0.004, side * Math.atan2(rise, bay));
        }
    }
  }
}

/** Posts up a gable, from the top of the walls to the slope over it, and a beam along its foot. */
function frameGable(tris: readonly P3[][], finish: keyof typeof FRAME, middle: Point2, out: Trim[]) {
  const { post, rail, gap, proud } = FRAME[finish];
  // Each gable is triangles in one upright plane.
  const planes = new Map<string, { alongX: boolean; line: number; tris: P3[][] }>();
  for (const tri of tris) {
    const alongX = tri.every((p) => Math.abs(p.y - tri[0].y) < 1e-4);
    const line = alongX ? tri[0].y : tri[0].x;
    const key = `${alongX}${line.toFixed(3)}`;
    if (!planes.has(key)) planes.set(key, { alongX, line, tris: [] });
    planes.get(key)!.tris.push(tri);
  }
  for (const { alongX, line, tris: face } of planes.values()) {
    const u = (p: P3) => (alongX ? p.x : p.y);
    const all = face.flat();
    const [lo, hi, foot] = [Math.min(...all.map(u)), Math.max(...all.map(u)), Math.min(...all.map((p) => p.z))];
    const away = Math.sign(line - (alongX ? middle.y : middle.x)) || 1;
    const heightAt = (s: number) => {
      let z = foot;
      for (const tri of face)
        tri.forEach((p, i) => {
          const q = tri[(i + 1) % 3];
          const [a, b] = [u(p), u(q)];
          if (s < Math.min(a, b) - 1e-6 || s > Math.max(a, b) + 1e-6) return;
          z = Math.max(z, Math.abs(b - a) < 1e-6 ? Math.max(p.z, q.z) : p.z + ((q.z - p.z) * (s - a)) / (b - a));
        });
      return z;
    };
    const put = (s: number, z0: number, length: number, height: number, stand: number) =>
      out.push({ of: "oak", center: alongX ? { x: s, y: line + away * (stand / 2 - 0.01) } : { x: line + away * (stand / 2 - 0.01), y: s }, z0, length, depth: stand + 0.02, height, angle: alongX ? 0 : Math.PI / 2 });
    put((lo + hi) / 2, foot + 0.02, hi - lo - 0.3, rail, proud + 0.004);
    const n = Math.max(2, Math.round((hi - lo) / gap));
    for (let i = 1; i < n; i++) {
      const s = lo + ((hi - lo) * i) / n;
      const top = Math.min(heightAt(s - post / 2), heightAt(s + post / 2)) - 0.04;
      if (top - foot > 0.3) put(s, foot, post, top - foot, proud);
    }
    // A collar across where the gable's tall enough for one.
    const collar = foot + (Math.max(...all.map((p) => p.z)) - foot) * 0.5;
    if (collar - foot > 1) {
      const on = Array.from({ length: 81 }, (_, i) => lo + ((hi - lo) * i) / 80).filter((s) => heightAt(s) > collar + rail + 0.05);
      if (on.length > 2) put((on[0] + on[on.length - 1]) / 2, collar, on[on.length - 1] - on[0], rail, proud + 0.002);
    }
  }
}

/** The sides of an outline as stretches with their outward normal; `turn` says whether each end is an outward corner. */
function sidesOf(ring: Ring) {
  const area = ring.reduce((s, p, i) => s + p.x * ring[(i + 1) % ring.length].y - ring[(i + 1) % ring.length].x * p.y, 0);
  const ccw = area > 0 ? ring : [...ring].reverse();
  const n = ccw.length;
  const outward = (i: number) => {
    const [a, b, c] = [ccw[(i + n - 1) % n], ccw[i], ccw[(i + 1) % n]];
    return (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) > 1e-9;
  };
  return ccw.map((a, i) => {
    const b = ccw[(i + 1) % n];
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const dir = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
    return { a, b, length, dir, out: { x: dir.y, y: -dir.x }, angle: Math.atan2(dir.y, dir.x), turn: [outward(i), outward((i + 1) % n)] as const };
  });
}

/** A band round an outline, standing `proud` of it; ends run on round outward corners. */
function band(ring: Ring, z0: number, height: number, proud: number, out: Trim[], keep: (p: Point2) => boolean = () => true) {
  for (const s of sidesOf(ring)) {
    const [from, to] = [s.turn[0] ? -proud : 0, s.length + (s.turn[1] ? proud : 0)];
    const at = (t: number, d: number): Point2 => ({ x: s.a.x + s.dir.x * t + s.out.x * d, y: s.a.y + s.dir.y * t + s.out.y * d });
    if (!keep(at((from + to) / 2, 0.05))) continue;
    out.push({ of: "stone", center: at((from + to) / 2, proud / 2 - 0.02), z0, length: to - from, depth: proud + 0.04, height, angle: s.angle });
  }
}

/** Stone blocks up every outward corner, long and short by turns, bands between the floors and a cornice under the roof. */
function classical(storeys: readonly Storey[], boxes: readonly Box[], flat: boolean, out: Trim[]) {
  const top = storeys[storeys.length - 1];
  storeys.forEach((floor, i) => {
    const sides = sidesOf(floor.outline);
    const foot = i === 0 ? 0 : floor.z0;
    if (!isAngled(floor.outline)) {
      const course = 0.34;
      const n = Math.max(1, Math.round((floor.z1 - foot - 0.2) / course));
      const each = (floor.z1 - foot - 0.2) / n;
      for (const s of sides)
        for (const end of [0, 1] as const) {
          if (!s.turn[end]) continue;
          for (let k = 0; k < n; k++) {
            // The block that's long on this side is short round the corner.
            const long = (k + end) % 2 ? 0.46 : 0.28;
            if (long * 2 > s.length) continue;
            const t = end ? s.length - long / 2 + 0.0125 : long / 2 - 0.0125;
            out.push({ of: "stone", center: { x: s.a.x + s.dir.x * t + s.out.x * 0.0025, y: s.a.y + s.dir.y * t + s.out.y * 0.0025 }, z0: foot + k * each + 0.012, length: long + 0.025, depth: 0.045, height: each - 0.024, angle: s.angle });
          }
        }
    }
    const last = floor === top;
    if (!last) band(floor.outline, floor.z1 - 0.02, 0.22, 0.05, out);
  });
  // The cornice in steps, each further out than the one under it.
  const under = flat ? top.z1 - 0.1 : top.z1 - 0.34;
  for (const [z, h, proud] of [[0, 0.12, 0.06], [0.12, 0.1, 0.14], [0.22, 0.12, 0.24]]) band(top.outline, under + z, h, proud, out);
  // Dentils under its top step.
  for (const s of sidesOf(top.outline)) {
    const n = Math.floor((s.length - 0.1) / 0.24);
    for (let k = 0; k < n; k++) {
      const t = s.length / 2 + (k - (n - 1) / 2) * 0.24;
      out.push({ of: "stone", center: { x: s.a.x + s.dir.x * t + s.out.x * 0.17, y: s.a.y + s.dir.y * t + s.out.y * 0.17 }, z0: under + 0.145, length: 0.11, depth: 0.08, height: 0.08, angle: s.angle });
    }
  }
  if (!flat) return;
  // A balustrade standing on the parapet: piers, balusters and a rail.
  for (const p of boxes) {
    if (p.kind !== "parapet" || p.section) continue;
    const z = p.z0 + p.height;
    const at = (t: number) => along(p.center, p.angle, t);
    const [low, rail] = [0.52, 0.1];
    const piers = Math.max(1, Math.round(p.length / 2.6));
    for (let i = 0; i <= piers; i++) out.push({ of: "stone", center: at(-p.length / 2 + 0.13 + ((p.length - 0.26) * i) / piers), z0: z, length: 0.26, depth: 0.26, height: low + rail + 0.05, angle: p.angle });
    out.push({ of: "stone", center: p.center, z0: z + low, length: p.length, depth: 0.2, height: rail, angle: p.angle });
    const bay = (p.length - 0.26) / piers;
    const count = Math.max(1, Math.round((bay - 0.26) / 0.21));
    for (let i = 0; i < piers; i++)
      for (let k = 0; k < count; k++) out.push({ of: "stone", center: at(-p.length / 2 + 0.26 + i * bay + ((bay - 0.26) * (k + 0.5)) / count), z0: z, length: 0.11, depth: 0.11, height: low, angle: p.angle, round: true });
  }
}

/** Rafter ends under the eaves, and the ends of the long beams under a roof that runs on past its gables. */
function rafters(storeys: readonly Storey[], roofs: readonly RoofPiece[], out: Trim[]) {
  const own = roofs.filter((p) => !p.section);
  const inHouse = (p: Point2, z: number) => storeys.some((s) => z > s.z0 + 0.1 && z < s.z1 + 1 && pointInRing(s.outline, p));
  for (const f of roofSurfaces(own).fascias) {
    const length = Math.hypot(f.b.x - f.a.x, f.b.y - f.a.y);
    const dir = { x: (f.b.x - f.a.x) / length, y: (f.b.y - f.a.y) / length };
    const inward = { x: -dir.y, y: dir.x };
    const n = Math.floor(length / 0.55);
    for (let i = 0; i <= n; i++) {
      const t = length / 2 + (i - n / 2) * 0.55;
      if (t < 0.06 || t > length - 0.06) continue;
      const edge = { x: f.a.x + dir.x * t, y: f.a.y + dir.y * t };
      const at = (d: number): Point2 => ({ x: edge.x + inward.x * d, y: edge.y + inward.y * d });
      // In as far as the wall. Under an eave that runs on over another wing there's none to see.
      let reach = 0;
      while (reach < 1.3 && !inHouse(at(reach + 0.05), f.z0 - 0.05)) reach += 0.05;
      if (reach < 0.2 || inHouse(at(0.02), f.z0 - 0.05)) continue;
      const from = 0.06;
      const far = reach >= 1.3 ? Math.min(reach, 1) : reach + 0.03;
      out.push({ of: "timber", center: at((from + far) / 2), z0: f.z0 - 0.13, length: far - from, depth: 0.07, height: 0.13, angle: Math.atan2(inward.y, inward.x) });
    }
  }
  for (const p of own) {
    if (!p.verge || p.upper) continue;
    const r = p.rect;
    const alongX = p.eaves.minY;
    const [lo, hi] = alongX ? [r.minY, r.maxY] : [r.minX, r.maxX];
    const mid = (lo + hi) / 2;
    const overhang = Math.max(0.3, p.verge / 2);
    for (const end of alongX ? (["minX", "maxX"] as const) : (["minY", "maxY"] as const)) {
      const inwards = end.startsWith("min") ? 1 : -1;
      for (const share of [0, 0.5, -0.5, 0.86, -0.86]) {
        const across = mid + (share * (hi - lo)) / 2;
        const long = p.verge - 0.1 + 0.05;
        const centre = r[end] + inwards * (0.1 + long / 2);
        const at = alongX ? { x: centre, y: across } : { x: across, y: centre };
        const z = p.z0 + p.slope * Math.max(0, Math.min(across - lo, hi - across) - 0.08) - 0.2;
        if (inHouse(at, p.z0 - 0.1) || Math.min(across - lo, hi - across) < overhang) continue;
        out.push({ of: "timber", center: at, z0: z, length: long, depth: 0.16, height: 0.2, angle: alongX ? 0 : Math.PI / 2 });
      }
    }
  }
}

/** Everything the house is trimmed with, in the look it has. */
export function trimsOf(model: HouseModel, appearance: Appearance): Trim[] {
  const out: Trim[] = [];
  for (const box of model.boxes) {
    if (!box.outward || box.cut || (box.kind !== "wall" && box.kind !== "lintel" && box.kind !== "sill")) continue;
    const finish = box.finish?.exterior ?? appearance.exterior;
    if (framed(finish)) frameOver(box, finish as keyof typeof FRAME, out);
  }
  const roofs = model.roofs ?? [];
  const middle = model.outside ? { x: (model.outside.minX + model.outside.maxX) / 2, y: (model.outside.minY + model.outside.maxY) / 2 } : { x: 0, y: 0 };
  for (const piece of roofs) {
    if (!piece.gable) continue;
    const finish = piece.finish?.exterior ?? appearance.exterior;
    if (framed(finish)) frameGable(roofSurfaces([piece]).gables, finish as keyof typeof FRAME, middle, out);
  }
  const storeys = model.storeys ?? [];
  if (!storeys.length) return out;
  if (appearance.trim === "classical") classical(storeys, model.boxes, !roofs.some((p) => !p.section), out);
  if (appearance.trim === "rafters") rafters(storeys, roofs, out);
  return out;
}
