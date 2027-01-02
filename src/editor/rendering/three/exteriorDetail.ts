import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { GLAZED_DOOR } from "@/domain/exterior/catalog";
import { pointInPolygon } from "@/domain/geometry/polygons";
import type { Box } from "./houseModel";
import { worldUVs } from "./materialTextures";
import type { P3, RoofSurfaces } from "./roofModel";

/**
 * The small things that make a house look built: sills and lintels at its
 * windows, a plinth at the foot of its walls, gutters, ridge tiles and
 * bargeboards on its roof, and panels, frames and handles on its doors. All
 * read off the house's own pieces, so they follow every edit; they're
 * drawing only, and clicks go through them to the house.
 */

const NONE = () => {};
const UP = new THREE.Vector3(0, 1, 0);

/** Shapes gathered under a material each, then drawn as one mesh a material. */
export class Details {
  private readonly made = new Map<THREE.Material, THREE.BufferGeometry[]>();

  add(material: THREE.Material, geometry: THREE.BufferGeometry) {
    const list = this.made.get(material) ?? [];
    list.push(geometry.index ? geometry.toNonIndexed() : geometry);
    this.made.set(material, list);
  }

  /** A box standing in the world, `matrix` placing its middle; `size` lays a texture on it in metres. */
  box(material: THREE.Material, w: number, h: number, d: number, matrix: THREE.Matrix4, size?: readonly [number, number] | null) {
    const g = new THREE.BoxGeometry(w, h, d);
    if (size) worldUVs(g, matrix, size);
    this.add(material, g.applyMatrix4(matrix));
  }

  group(): THREE.Group {
    const group = new THREE.Group();
    for (const [material, list] of this.made) {
      const geometry = mergeGeometries(list);
      for (const g of list) g.dispose();
      if (!geometry) continue;
      const mesh = new THREE.Mesh(geometry, material);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.raycast = NONE;
      group.add(mesh);
    }
    return group;
  }
}

/** What an outside wall's sills, lintels and plinth are made of. */
export interface Dressing {
  sill: THREE.Material;
  /** Stone or brick over openings; none on boarded and rendered walls. */
  lintel: { material: THREE.Material; size: readonly [number, number] | null; upright: boolean } | null;
  plinth: THREE.Material | null;
}

const PLINTH = 0.15;
const PROUD = 0.012;

/** Sills under windows, lintels over openings and a plinth at the ground, for one outside wall piece. */
export function dressWall(out: Details, box: Box, dressing: Dressing, atWindow: boolean) {
  if (!box.outward) return;
  const place = (along: number, z: number, away: number) => {
    const m = new THREE.Matrix4().makeRotationY(box.angle);
    const [c, s] = [Math.cos(box.angle), Math.sin(box.angle)];
    return m.setPosition(box.center.x + box.outward!.x * away + c * along, z, -(box.center.y + box.outward!.y * away + s * along));
  };
  const face = box.depth / 2;
  if (box.kind === "sill" && atWindow) {
    const top = box.z0 + box.height;
    out.box(dressing.sill, box.length + 0.12, 0.055, 0.17, place(0, top + 0.006, face - 0.03));
  }
  if (box.kind === "lintel" && !box.plain && dressing.lintel && box.height > 0.12) {
    const { material, size, upright } = dressing.lintel;
    const h = Math.min(0.215, box.height);
    const [w, d] = [box.length + 0.2, 0.03];
    const m = place(0, box.z0 + h / 2, face - d / 2 + PROUD);
    const g = new THREE.BoxGeometry(w, h, d);
    if (size) {
      worldUVs(g, m, [1, 1]);
      const uv = g.attributes.uv;
      // Bricks on end: the courses run across the lintel, one brick tall.
      for (let i = 0; i < uv.count; i++) {
        const [u, v] = [uv.getX(i), uv.getY(i) - box.z0];
        if (upright) uv.setXY(i, (v + 0.005) / size[0], u / size[1]);
        else uv.setXY(i, u / size[0], v / size[1]);
      }
    }
    out.add(material, g.applyMatrix4(m));
  }
  if (dressing.plinth && box.z0 < 0.01 && box.height > PLINTH && (box.kind === "wall" || box.kind === "sill")) {
    out.box(dressing.plinth, box.length + (box.kind === "wall" ? PROUD * 2 : 0), PLINTH, 0.04, place(0, PLINTH / 2, face - 0.02 + PROUD));
  }
}

/** A round bar from one point to another. */
function bar(a: THREE.Vector3, b: THREE.Vector3, r: number, sides: number, open = false, start = 0, sweep = Math.PI * 2): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(r, r, a.distanceTo(b), sides, 1, open, start, sweep);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, b.clone().sub(a).normalize()));
  return g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
}

const at3 = (p: P3) => new THREE.Vector3(p.x, p.z, -p.y);

/** What a thatched roof is finished with: its own straw, and its size in metres. */
export interface Straw {
  material: THREE.Material;
  size: readonly [number, number];
}

/** A round roll of straw from one point to another, the stalks running over it. */
function roll(straw: Straw, a: THREE.Vector3, b: THREE.Vector3, r: number): THREE.BufferGeometry {
  const g = bar(a, b, r, 14);
  const uv = g.attributes.uv;
  const [along, round] = [a.distanceTo(b) / straw.size[0], (Math.PI * 2 * r) / straw.size[1]];
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getY(i) * along, uv.getX(i) * round);
  return g;
}

/** Gutters along the eaves, tiles over the ridges and hips, and boards up the gable ends. Thatch has none of these: it ends in a thick edge of straw and is capped with a roll of it. */
export function dressRoof(out: Details, surfaces: RoofSurfaces, trim: THREE.Material, ridge: THREE.Material | null, middle: { x: number; y: number }, scale = 1, straw: Straw | null = null) {
  for (const f of surfaces.fascias) {
    const length = Math.hypot(f.b.x - f.a.x, f.b.y - f.a.y);
    if (length < 0.3) continue;
    // Outside is on the right going a → b.
    const n = { x: (f.b.y - f.a.y) / length, y: -(f.b.x - f.a.x) / length };
    const r = (straw ? 0.15 : 0.06) * scale;
    const z = straw ? f.z1 - r * 0.8 : f.z1 - 0.035;
    const [a, b] = [f.a, f.b].map((p) => at3({ x: p.x + n.x * r, y: p.y + n.y * r, z }));
    if (straw) {
      // Rounds off the fascia, and the corners where two edges meet.
      const inward = new THREE.Vector3(-n.x, 0, n.y).multiplyScalar(r * 0.75);
      for (const end of [a, b]) out.add(straw.material, new THREE.SphereGeometry(r, 12, 8).translate(...end.add(inward).toArray()));
      out.add(straw.material, roll(straw, a, b, r));
    } else out.add(trim, bar(a, b, r, 12));
  }
  if (ridge) {
    const { slopes } = surfaces;
    for (let i = 0; i < slopes.length; i++) {
      const s = slopes[i];
      if (Math.hypot(s.a, s.b) < 0.05) continue;
      const zi = (x: number, y: number) => s.a * x + s.b * y + s.c;
      for (const polygon of s.polygons) {
        const ring = polygon.outer;
        ring.forEach((p, k) => {
          const q = ring[(k + 1) % ring.length];
          const length = Math.hypot(q.x - p.x, q.y - p.y);
          if (length < 0.25) return;
          for (let j = i + 1; j < slopes.length; j++) {
            const t = slopes[j];
            const zj = (x: number, y: number) => t.a * x + t.b * y + t.c;
            if (Math.abs(zi(p.x, p.y) - zj(p.x, p.y)) > 1e-3 || Math.abs(zi(q.x, q.y) - zj(q.x, q.y)) > 1e-3) continue;
            // Just inside this slope the other would be higher over a ridge or hip, and lower along a valley.
            const inside = { x: (p.x + q.x) / 2 - ((q.y - p.y) / length) * 0.05, y: (p.y + q.y) / 2 + ((q.x - p.x) / length) * 0.05 };
            if (zj(inside.x, inside.y) <= zi(inside.x, inside.y) + 1e-6) continue;
            const [a, b] = [at3({ ...p, z: zi(p.x, p.y) - 0.045 * scale }), at3({ ...q, z: zi(q.x, q.y) - 0.045 * scale })];
            const r = 0.1 * scale;
            if (straw) {
              out.add(straw.material, roll(straw, a, b, r * 1.7));
              for (const end of [a, b]) out.add(straw.material, new THREE.SphereGeometry(r * 1.7, 12, 8).translate(end.x, end.y, end.z));
              break;
            }
            out.add(ridge, bar(a, b, r, 14));
            // Where one tile laps the next.
            const span = a.distanceTo(b);
            const step = 0.45 * scale;
            const dir = b.clone().sub(a).normalize();
            for (let d = step; d < span - 0.08; d += step) out.add(ridge, bar(a.clone().addScaledVector(dir, d - 0.022), a.clone().addScaledVector(dir, d + 0.022), r + 0.012 * scale, 14));
            break;
          }
        });
      }
    }
  }
  // The slanting outer edges of the gable ends: edges no other triangle shares.
  const edges = new Map<string, [P3, P3] | null>();
  const name = (p: P3) => `${p.x.toFixed(3)},${p.y.toFixed(3)},${p.z.toFixed(3)}`;
  for (const tri of surfaces.gables) {
    tri.forEach((p, i) => {
      const q = tri[(i + 1) % 3];
      const key = [name(p), name(q)].sort().join("|");
      edges.set(key, edges.has(key) ? null : [p, q]);
    });
  }
  for (const edge of edges.values()) {
    if (!edge) continue;
    const [p, q] = edge[0].z < edge[1].z ? edge : [edge[1], edge[0]];
    const flat = Math.hypot(q.x - p.x, q.y - p.y);
    if (flat < 0.1 || q.z - p.z < 0.05) continue;
    const alongX = Math.abs(q.x - p.x) > Math.abs(q.y - p.y);
    const n = alongX ? { x: 0, y: Math.sign(p.y - middle.y) } : { x: Math.sign(p.x - middle.x), y: 0 };
    // A gable the roof carries on past is under it, and has its boards further out.
    const past = { x: (p.x + q.x) / 2 + n.x * 0.1, y: (p.y + q.y) / 2 + n.y * 0.1 };
    const over = surfaces.slopes.some((s) => Math.abs(s.a * past.x + s.b * past.y + s.c - (p.z + q.z) / 2) < 0.3 && s.polygons.some((polygon) => pointInPolygon(polygon, past)));
    if (over) continue;
    if (straw) {
      const r = 0.13 * scale;
      const [a, b] = [p, q].map((e) => at3({ x: e.x + n.x * r * 0.4, y: e.y + n.y * r * 0.4, z: e.z - r * 0.6 }));
      out.add(straw.material, roll(straw, a, b, r));
      continue;
    }
    const [board, depth] = [0.17 * scale, 0.05];
    const length = Math.hypot(flat, q.z - p.z);
    const dir = at3(q).sub(at3(p)).normalize();
    const away = new THREE.Vector3(n.x, 0, -n.y);
    const up = new THREE.Vector3().crossVectors(away, dir);
    if (up.y < 0) up.negate();
    const m = new THREE.Matrix4().makeBasis(dir, up, new THREE.Vector3().crossVectors(dir, up));
    const centre = at3(p).add(at3(q)).multiplyScalar(0.5).addScaledVector(up, 0.018 - board / 2).addScaledVector(away, depth / 2);
    out.box(trim, length + 0.05, board, depth, m.setPosition(centre));
  }
}

/** The parts of an outside door, hung on its leaf: a frame round it, and panels and a handle, or panes where it's wide enough to be a garden door. */
export function dressDoor(leaf: THREE.Mesh, box: Box, m: { frame: THREE.Material; leaf: THREE.Material; metal: THREE.Material }) {
  const out = new Details();
  const { length: w, height: h } = box;
  const put = (material: THREE.Material, bw: number, bh: number, bd: number, x: number, y: number, z = 0) => out.box(material, bw, bh, bd, new THREE.Matrix4().setPosition(x, y - h / 2, z));
  const jamb = 0.055;
  put(m.frame, jamb, h, 0.13, -w / 2 + jamb / 2, h / 2);
  put(m.frame, jamb, h, 0.13, w / 2 - jamb / 2, h / 2);
  put(m.frame, w, jamb, 0.13, 0, h - jamb / 2);
  put(m.frame, w, 0.03, 0.2, 0, 0.015);
  if (glazedDoor(box)) {
    const n = Math.max(w > GLAZED_DOOR ? 2 : 1, Math.round(w / 0.95));
    const each = (w - jamb * 2) / n;
    for (let i = 0; i < n; i++) {
      const x = -w / 2 + jamb + each * (i + 0.5);
      for (const side of [-1, 1]) put(m.frame, 0.07, h - jamb, 0.07, x + side * (each / 2 - 0.035), (h - jamb) / 2);
      put(m.frame, each, 0.08, 0.07, x, h - jamb - 0.04);
      put(m.frame, each, 0.13, 0.07, x, 0.085);
    }
    for (const side of [-1, 1]) put(m.metal, 0.02, 0.2, 0.12, (n % 2 ? each / 2 : 0) + side * 0.05, 1.02);
  } else {
    // Two columns of raised panels, the top pair short.
    const [x0, stile] = [w / 2 - jamb, 0.1];
    const each = (x0 * 2 - stile * 3) / 2;
    const rows = [[0.2, 0.86], [1.02, 1.6], [1.7, h - jamb - 0.12]];
    for (const [lo, hi] of rows) {
      if (hi - lo < 0.08 || each < 0.08) continue;
      for (const side of [-1, 1]) {
        const x = side * (each / 2 + stile / 2);
        for (const [pw, ph, d] of [[each, hi - lo, 0.062], [each - 0.07, hi - lo - 0.07, 0.078]]) put(m.leaf, pw, ph, d, x, (lo + hi) / 2);
      }
    }
    put(m.metal, 0.05, 0.16, 0.055, x0 - 0.06, 1.02);
    put(m.metal, 0.12, 0.022, 0.11, x0 - 0.1, 1.04);
    put(m.metal, 0.26, 0.05, 0.052, 0, 0.94);
  }
  leaf.add(out.group());
}

/** Outside doors wide enough to be a pair open onto the garden, and are glass; so is any onto a balcony. */
export const glazedDoor = (box: Pick<Box, "length" | "glazed">) => !!box.glazed || box.length > GLAZED_DOOR;
