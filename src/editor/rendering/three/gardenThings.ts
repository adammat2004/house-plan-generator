import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { GARDEN_WALL_HEIGHT, GATE_HEIGHT, type EXTERIOR_FINISHES, type GROUND_STYLES } from "@/domain/exterior/catalog";
import { groundRect, groundStyle } from "@/domain/exterior/grounds";
import { SIDE_NORMAL } from "@/domain/geometry/outline";
import { rectToPolygon } from "@/domain/geometry/polygons";
import type { GardenThing, Id, Point2 } from "@/domain/plan/types";
import { poolOutline } from "../scene/poolShape";
import type { BedSpot } from "./beds";
import { random, worldUVs } from "./materialTextures";
import type { Planting, Specimen } from "./planting";
import { basin, flat, poolRing, poolTiles, ripples, WATER_LEVEL, waterMaterial, type PoolShape } from "./water";

/**
 * What people put in the garden that isn't a building: pools, hot tubs,
 * kitchens, fires, fountains, courts, planting, walls and gates, as meshes.
 * Each is drawn in its own frame, x across its front, z out toward it and y
 * up, and carries its `groundId` so it can be picked. Garden rooms, pergolas
 * and carports are boxes and roofs, in groundsModel.
 */

type Finish = { material: THREE.Material; size: readonly [number, number] | null };
export interface ThingMaterials {
  std(color: string, extra?: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial;
  facing(finish: (typeof EXTERIOR_FINISHES)[number]): Finish;
  timber: Finish;
  stone: THREE.Material;
  /** A texture made once and kept with the rest. */
  keep(key: string, make: () => THREE.Texture | null): THREE.Texture | null;
  /** Full planting, where there's a graphics card to draw it. */
  planting: Planting | null;
  /** The house is being pulled about. */
  moving: boolean;
}

/** How wide the stone edge round a pool is, m. */
export const COPING = 0.32;

const IRON = "#26292b";
const FIRE = "#ff8a2b";

/** One thing's pieces, gathered by what they're made of and drawn together. */
class Pieces {
  private readonly by = new Map<THREE.Material, { geometries: THREE.BufferGeometry[]; size: Finish["size"]; shadow: boolean }>();

  add(of: THREE.Material | Finish, geometry: THREE.BufferGeometry, shadow = true) {
    const finish = "material" in of ? of : { material: of, size: null };
    let set = this.by.get(finish.material);
    if (!set) this.by.set(finish.material, (set = { geometries: [], size: finish.size, shadow }));
    set.geometries.push(geometry.index ? geometry.toNonIndexed() : geometry);
  }

  /** A block: `x0`–`x1` across, `y0`–`y1` up, `z0`–`z1` out. */
  box(of: THREE.Material | Finish, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) {
    this.add(of, new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2));
  }

  /** A round block standing at a point, `top` across the top where it tapers. */
  drum(of: THREE.Material | Finish, x: number, z: number, r: number, y0: number, y1: number, top = r, sides = 32) {
    this.add(of, new THREE.CylinderGeometry(top, r, y1 - y0, sides).translate(x, (y0 + y1) / 2, z));
  }

  into(group: THREE.Group) {
    for (const [material, { geometries, size, shadow }] of this.by) {
      const merged = mergeGeometries(geometries);
      geometries.forEach((g) => g.dispose());
      if (!merged) continue;
      if (size) worldUVs(merged, new THREE.Matrix4(), size);
      const mesh = new THREE.Mesh(merged, material);
      mesh.castShadow = shadow;
      mesh.receiveShadow = true;
      group.add(mesh);
    }
  }
}

/** The ground each pool opens, in plan coordinates, so the lawn can be cut away over it. */
export function poolOpenings(things: readonly GardenThing[]): Point2[][] {
  return things.flatMap((g) => (g.kind === "pool" ? [poolOutline(g, COPING)] : []));
}

export function gardenThings(things: readonly GardenThing[], m: ThingMaterials): THREE.Object3D[] {
  return things.flatMap((g) => {
    if (g.kind === "garden_room" || g.kind === "pergola" || g.kind === "carport") return [];
    const group = new THREE.Group();
    const out = SIDE_NORMAL[g.facing];
    group.position.set(g.position.x, 0, -g.position.y);
    group.rotation.y = Math.atan2(out.x, -out.y);
    const pieces = new Pieces();
    draw(g, pieces, group, m);
    pieces.into(group);
    tag(group, g.id);
    return [group];
  });
}

const tag = (o: THREE.Object3D, id: Id) => o.traverse((c) => void (c.userData.groundId = id));

/** Planting can't be clicked, as its leaves are thousands of cards: this block stands in for it, unseen. */
function handle(group: THREE.Group, w: number, h: number, d: number, y = h / 2) {
  const material = new THREE.MeshBasicMaterial();
  material.visible = false;
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d).translate(0, y, 0), material);
  mesh.userData.unseen = true;
  group.add(mesh);
}

function draw(g: Exclude<GardenThing, { kind: "garden_room" | "pergola" | "carport" }>, p: Pieces, group: THREE.Group, m: ThingMaterials) {
  const [w, d] = [g.width / 2, g.depth / 2];
  const iron = () => m.std(IRON, { roughness: 0.45, metalness: 0.5 });
  switch (g.kind) {
    case "pool":
      return pool(g, p, m);
    case "hot_tub": {
      const [water, shell, side] = [waterMaterial(m.keep("water:ripples", ripples)), m.std("#e9eef0", { roughness: 0.4 }), m.timber];
      const round = groundStyle(g) === "round";
      if (round) {
        const sx = g.depth === g.width ? 1 : d / w;
        const ring = (r0: number, r1: number, y: number) => new THREE.RingGeometry(r0, r1, 40).rotateX(-Math.PI / 2).translate(0, y, 0).scale(1, 1, sx);
        p.add(side, new THREE.CylinderGeometry(w, w, 0.86, 40, 1, true).translate(0, 0.43, 0).scale(1, 1, sx));
        for (const y of [0.18, 0.66]) p.add(iron(), new THREE.CylinderGeometry(w + 0.012, w + 0.012, 0.05, 40, 1, true).translate(0, y, 0).scale(1, 1, sx));
        p.add(shell, ring(w - 0.16, w + 0.02, 0.88));
        p.add(shell, new THREE.CylinderGeometry(w - 0.16, w - 0.3, 0.5, 40, 1, true).scale(-1, 1, 1).translate(0, 0.63, 0).scale(1, 1, sx));
        p.add(water, new THREE.CircleGeometry(w - 0.17, 40).rotateX(-Math.PI / 2).translate(0, 0.76, 0).scale(1, 1, sx), false);
        p.add(m.std("#7cc7d4", { emissive: "#2aa5bd", emissiveIntensity: 0.5 }), new THREE.CircleGeometry(w - 0.17, 40).rotateX(-Math.PI / 2).translate(0, 0.45, 0).scale(1, 1, sx));
      } else {
        for (const [x0, x1, z0, z1] of [[-w, w, -d, -d + 0.16], [-w, w, d - 0.16, d], [-w, -w + 0.16, -d + 0.16, d - 0.16], [w - 0.16, w, -d + 0.16, d - 0.16]]) {
          p.box(side, x0, x1, 0, 0.84, z0, z1);
          p.box(shell, x0 - 0.01, x1 + 0.01, 0.84, 0.88, z0 - 0.01, z1 + 0.01);
        }
        p.box(m.std("#7cc7d4", { emissive: "#2aa5bd", emissiveIntensity: 0.5 }), -w + 0.16, w - 0.16, 0.3, 0.45, -d + 0.16, d - 0.16);
        p.add(water, new THREE.PlaneGeometry(g.width - 0.32, g.depth - 0.32).rotateX(-Math.PI / 2).translate(0, 0.76, 0), false);
      }
      // Two steps up to it, at the front.
      p.box(side, -0.4, 0.4, 0, 0.4, d, d + 0.3);
      return;
    }
    case "outdoor_kitchen":
      return kitchen(g, p, m, iron());
    case "fire_pit": {
      const benches = groundStyle(g) === "benches";
      const r = benches ? Math.min(w, d) * 0.28 : Math.min(w, d) * 0.72;
      const stone = m.facing("stone");
      p.drum(stone, 0, 0, r, 0, 0.42);
      p.add(m.stone, new THREE.RingGeometry(r * 0.68, r + 0.05, 32).rotateX(-Math.PI / 2).translate(0, 0.43, 0));
      p.drum(m.std("#1c1816", { roughness: 1 }), 0, 0, r * 0.7, 0.4, 0.425);
      fire(p, m, r * 0.55, 0.42);
      if (benches) {
        // Two curved seats round it, open at the front and back.
        const seat = Math.min(w, d);
        for (const turn of [0, Math.PI]) {
          const arch = new THREE.Shape();
          arch.absarc(0, 0, seat, -1.05, 1.05, false);
          arch.absarc(0, 0, seat - 0.48, 1.05, -1.05, true);
          const solid = (y: number, h: number) => new THREE.ExtrudeGeometry(arch, { depth: h, bevelEnabled: false, curveSegments: 24 }).rotateX(-Math.PI / 2).translate(0, y, 0).rotateY(turn);
          p.add(stone, solid(0, 0.36));
          p.add(m.timber, solid(0.36, 0.06));
        }
      }
      return;
    }
    case "fountain": {
      const [stone, water] = [m.stone, waterMaterial(m.keep("water:ripples", ripples))];
      const dark = m.std("#51777d", { roughness: 0.5 });
      if (groundStyle(g) === "reflecting") {
        for (const [x0, x1, z0, z1] of [[-w, w, -d, -d + 0.25], [-w, w, d - 0.25, d], [-w, -w + 0.25, -d + 0.25, d - 0.25], [w - 0.25, w, -d + 0.25, d - 0.25]]) p.box(stone, x0, x1, 0, 0.36, z0, z1);
        p.box(dark, -w + 0.25, w - 0.25, 0, 0.12, -d + 0.25, d - 0.25);
        p.add(water, new THREE.PlaneGeometry(g.width - 0.5, g.depth - 0.5).rotateX(-Math.PI / 2).translate(0, 0.3, 0), false);
        return;
      }
      const r = Math.min(w, d);
      const profile = (points: number[][]) => new THREE.LatheGeometry(points.map(([x, y]) => new THREE.Vector2(x * r, y)), 40);
      p.add(stone, profile([[0, 0.02], [1, 0.02], [1, 0.12], [0.95, 0.18], [0.95, 0.42], [1, 0.5], [0.86, 0.5], [0.86, 0.2], [0, 0.2]]));
      const tall = Math.min(1.5, r * 1.3);
      p.add(stone, profile([[0.16, 0.2], [0.09, 0.4], [0.09, 0.42 + tall * 0.38], [0.55, 0.56 + tall * 0.42], [0.57, 0.62 + tall * 0.42], [0.5, 0.6 + tall * 0.42], [0.06, 0.5 + tall * 0.42], [0.05, 0.5 + tall * 0.75], [0.28, 0.58 + tall * 0.8], [0.29, 0.62 + tall * 0.8], [0.04, 0.58 + tall * 0.8], [0.05, 0.7 + tall * 0.88], [0, 0.78 + tall * 0.9]]));
      const disc = (k: number, y: number) => p.add(water, new THREE.CircleGeometry(r * k, 40).rotateX(-Math.PI / 2).translate(0, y, 0), false);
      disc(0.87, 0.4);
      disc(0.51, 0.605 + tall * 0.42);
      disc(0.26, 0.61 + tall * 0.8);
      // Water falling from bowl to bowl, in thin threads.
      const fall = m.std("#e6f4f7", { transparent: true, opacity: 0.6, roughness: 0.2, depthWrite: false });
      for (const [k, top, bottom, n] of [[0.29, 0.6 + tall * 0.8, 0.6 + tall * 0.42, 14], [0.57, 0.6 + tall * 0.42, 0.4, 22]])
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2;
          p.add(fall, new THREE.CylinderGeometry(0.008, 0.014, top - bottom, 5).translate(Math.cos(a) * r * (k + 0.03), (top + bottom) / 2, Math.sin(a) * r * (k + 0.03)), false);
        }
      return;
    }
    case "court":
      return court(g, p, m, iron());
    case "tree": {
      const r = Math.min(w, d);
      const style = groundStyle(g) as Specimen;
      group.add(m.planting ? m.planting.specimen(style, r) : plainTree(style, r, m));
      return handle(group, r * 1.7, r * (style === "cypress" ? 7 : style === "palm" ? 2.6 : 2.8), r * 1.7);
    }
    case "flower_bed": {
      p.box(m.std("#5a4a3b", { roughness: 1 }), -w, w, -0.02, 0.05, -d, d);
      const spots = bedSpots(groundStyle(g) as (typeof GROUND_STYLES)["flower_bed"][number], g.width, g.depth);
      if (m.planting) group.add(m.planting.plants(spots));
      else for (const s of spots) p.add(m.std(PLAIN_BED[s.kind === "flower" ? s.tone % 4 : 4]), new THREE.IcosahedronGeometry(s.kind === "flower" ? 0.1 : s.size * 0.8, 1).translate(s.x, s.kind === "flower" ? s.size : s.size * 0.5, -s.y));
      return handle(group, g.width, 0.4, g.depth);
    }
    case "garden_wall":
      return gardenWall(g, p, group, m, iron());
    case "gates": {
      const PIER = 0.45;
      const h = GATE_HEIGHT;
      const stone = m.facing("stone");
      for (const x of [-w, w - PIER]) {
        p.box(stone, x, x + PIER, 0, h + 0.15, -PIER / 2, PIER / 2);
        p.box(m.stone, x - 0.05, x + PIER + 0.05, h + 0.15, h + 0.24, -PIER / 2 - 0.05, PIER / 2 + 0.05);
        p.add(m.stone, new THREE.SphereGeometry(0.15, 20, 14).translate(x + PIER / 2, h + 0.37, 0));
      }
      const half = w - PIER;
      const metal = groundStyle(g) === "metal";
      const of = metal ? iron() : m.timber;
      for (const side of [-1, 1]) {
        const at = (u: number) => side * u;
        const span = (u0: number, u1: number, y0: number, y1: number, t: number) => p.box(of, Math.min(at(u0), at(u1)), Math.max(at(u0), at(u1)), y0, y1, -t, t);
        // The tops sweep up to the piers.
        const top = (u: number) => h - 0.35 + 0.3 * (u / half) ** 2;
        if (metal) {
          for (const y of [0.12, 1]) span(0.02, half - 0.02, y, y + 0.04, 0.02);
          const n = Math.max(2, Math.round((half - 0.04) / 0.12));
          for (let i = 0; i <= n; i++) {
            const u = 0.03 + ((half - 0.06) * i) / n;
            const thick = i === 0 || i === n ? 0.022 : 0.009;
            span(u - thick, u + thick, 0.06, top(u), thick);
          }
          for (let i = 0; i < 8; i++) {
            const [u0, u1] = [0.02 + ((half - 0.04) * i) / 8, 0.02 + ((half - 0.04) * (i + 1)) / 8];
            const y = (top(u0) + top(u1)) / 2;
            span(u0, u1 + 0.005, y - 0.03, y + 0.015, 0.016);
          }
        } else {
          const n = Math.max(3, Math.round(half / 0.14));
          for (let i = 0; i < n; i++) {
            const [u0, u1] = [0.01 + ((half - 0.02) * i) / n, 0.004 + ((half - 0.02) * (i + 1)) / n];
            span(u0, u1, 0.06, top((u0 + u1) / 2), 0.02);
          }
          for (const y of [0.3, 1.1]) span(0.01, half - 0.01, y, y + 0.12, 0.035);
        }
      }
      return;
    }
  }
}

function pool(g: Extract<GardenThing, { kind: "pool" }>, p: Pieces, m: ThingMaterials) {
  const shape = groundStyle(g) as PoolShape;
  const [edge, inner] = [poolRing(shape, g.width, g.depth), poolRing(shape, g.width, g.depth, COPING)];
  const coping = new THREE.Shape(edge.map((q) => new THREE.Vector2(q.x, q.y)));
  coping.holes.push(new THREE.Path(inner.map((q) => new THREE.Vector2(q.x, q.y))));
  p.add(m.std("#e4ded2", { roughness: 0.8 }), new THREE.ExtrudeGeometry(coping, { depth: 0.09, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(0, -0.02, 0));
  // Lit from under the water, so it glows a little at dusk.
  const tiles = m.std("#ffffff", { map: m.keep("water:tiles", poolTiles), roughness: 0.5, emissive: "#1f8ea3", emissiveIntensity: 0.22 });
  for (const face of basin(inner, 0.05)) p.add(tiles, face, false);
  // Steps down into it at the left end.
  if (shape === "rectangle" || shape === "l_shaped") for (let i = 0; i < 3; i++) p.box(tiles, -g.width / 2 + COPING, -g.width / 2 + COPING + 0.35 * (3 - i), -1.45, -0.32 - 0.32 * i, -g.depth / 2 + COPING, -g.depth / 2 + COPING + Math.min(1.8, g.depth - 2 * COPING));
  p.add(waterMaterial(m.keep("water:ripples", ripples)), flat(inner, -WATER_LEVEL, 2.4), false);
  // Loungers on the paving beside a pool long enough, on the side away from the house.
  if (g.surround !== "none" && g.width >= 6) {
    const [frame, pad] = [m.timber, m.std("#f3efe6", { roughness: 0.95 })];
    const z = g.depth / 2 + 0.85;
    for (const x of [-1.2, 1.2]) {
      p.box(frame, x - 0.95, x + 0.95, 0.2, 0.27, z - 0.33, z + 0.33);
      for (const dx of [-0.8, 0.8]) for (const dz of [-0.27, 0.27]) p.box(frame, x + dx - 0.03, x + dx + 0.03, 0.03, 0.2, z + dz - 0.03, z + dz + 0.03);
      const back = Math.sign(x);
      p.box(pad, Math.min(x + back * 0.35, x - back * 0.93), Math.max(x + back * 0.35, x - back * 0.93), 0.27, 0.35, z - 0.3, z + 0.3);
      p.add(pad, new THREE.BoxGeometry(0.72, 0.08, 0.6).rotateZ(back * 0.7).translate(x + back * 0.61, 0.52, z));
    }
  }
}

function fire(p: Pieces, m: ThingMaterials, r: number, y: number) {
  const [log, flame, heart] = [m.std("#4a382a", { roughness: 1 }), m.std(FIRE, { emissive: FIRE, emissiveIntensity: 1.6, transparent: true, opacity: 0.85 }), m.std("#ffd97a", { emissive: "#ffc04a", emissiveIntensity: 2 })];
  for (let i = 0; i < 4; i++) p.add(log, new THREE.CylinderGeometry(0.035, 0.045, r * 1.5, 8).rotateZ(1.25).rotateY(i * 0.8).translate(0, y + 0.06, 0));
  const rnd = random(12);
  for (let i = 0; i < 9; i++) {
    const [a, k, h] = [i * 2.4, rnd() * 0.55 * r, 0.16 + rnd() * 0.24];
    p.add(i % 3 ? flame : heart, new THREE.ConeGeometry(0.045 + rnd() * 0.04, h, 7).translate(Math.cos(a) * k, y + h / 2 + 0.03, Math.sin(a) * k), false);
  }
}

function kitchen(g: Extract<GardenThing, { kind: "outdoor_kitchen" }>, p: Pieces, m: ThingMaterials, iron: THREE.Material) {
  const w = g.width / 2;
  const front = g.depth / 2;
  const back = -front;
  const deep = Math.min(0.75, g.depth);
  const style = groundStyle(g);
  p.box(m.facing("stone"), -w + 0.03, w - 0.03, 0, 0.86, back + 0.03, back + deep - 0.03);
  p.box(m.std("#3d4042", { roughness: 0.35 }), -w, w, 0.86, 0.91, back, back + deep);
  const steel = m.std("#c3c6c7", { roughness: 0.3, metalness: 0.7 });
  const mid = back + deep / 2;
  // A grill with its hood, towards the right.
  const at = Math.min(w - 0.55, w * 0.35);
  p.box(steel, at - 0.42, at + 0.42, 0.62, 0.92, back + deep - 0.05, back + deep + 0.01);
  p.box(iron, at - 0.42, at + 0.42, 0.91, 0.98, mid - 0.26, mid + 0.26);
  p.add(steel, new THREE.CylinderGeometry(0.27, 0.27, 0.84, 24, 1, false, 0, Math.PI).rotateZ(Math.PI / 2).rotateY(0).translate(at, 0.98, mid));
  p.box(iron, at - 0.3, at + 0.3, 1.1, 1.13, mid + 0.27, mid + 0.31);
  // A basin and tap on the left.
  p.box(steel, -w + 0.3, -w + 0.75, 0.9, 0.915, mid - 0.18, mid + 0.18);
  p.drum(steel, -w + 0.52, mid - 0.24, 0.015, 0.91, 1.18);
  p.box(steel, -w + 0.505, -w + 0.535, 1.16, 1.19, mid - 0.24, mid - 0.05);
  if (style === "pizza_oven") {
    const x = Math.max(-w + 1.15, -w * 0.25);
    const clay = m.std("#e2d3bd", { roughness: 0.95 });
    p.add(clay, new THREE.SphereGeometry(0.4, 28, 14, 0, Math.PI * 2, 0, Math.PI / 2).translate(x, 0.91, mid));
    p.box(clay, x - 0.2, x + 0.2, 0.91, 1.17, mid + 0.2, mid + 0.42);
    p.box(m.std("#241a14", { emissive: FIRE, emissiveIntensity: 0.5 }), x - 0.14, x + 0.14, 0.93, 1.1, mid + 0.41, mid + 0.425);
    p.drum(clay, x, mid - 0.12, 0.08, 1.2, 1.6);
  }
  if (style === "bar") {
    // A raised counter behind, with stools on the far side.
    p.box(m.timber, -w, w, 1.08, 1.13, back - 0.28, back + 0.08);
    p.box(m.facing("stone"), -w + 0.03, w - 0.03, 0.86, 1.08, back + 0.02, back + 0.08);
    for (let x = -w + 0.45; x <= w - 0.4; x += 0.75) {
      p.drum(m.timber, x, back - 0.5, 0.17, 0.72, 0.77);
      p.drum(iron, x, back - 0.5, 0.025, 0.02, 0.72);
      p.drum(iron, x, back - 0.5, 0.18, 0, 0.02);
    }
  }
}

function court(g: Extract<GardenThing, { kind: "court" }>, p: Pieces, m: ThingMaterials, iron: THREE.Material) {
  // Drawn along its longer way, whichever that is.
  const turned = g.width > g.depth;
  const [w, d] = turned ? [g.depth / 2, g.width / 2] : [g.width / 2, g.depth / 2];
  const block = (of: THREE.Material | Finish, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => (turned ? p.box(of, z0, z1, y0, y1, x0, x1) : p.box(of, x0, x1, y0, y1, z0, z1));
  const line = m.std("#f5f5f0", { roughness: 0.9 });
  const TOP = 0.035;
  const rule = (x0: number, x1: number, z0: number, z1: number) => block(line, x0, x1, TOP, TOP + 0.004, z0, z1);
  const LINE = 0.05;
  const frame = (x: number, z0: number, z1: number) => {
    for (const s of [-1, 1]) rule(s * x - LINE / 2, s * x + LINE / 2, z0, z1);
    for (const z of [z0, z1]) rule(-x, x, z - LINE / 2, z + LINE / 2);
  };
  const style = groundStyle(g);
  if (style === "putting") {
    const green = m.std("#7fa35a", { roughness: 1 });
    p.add(green, flat(poolRing("freeform", g.width, g.depth), 0.02));
    for (const [x, z] of [[-0.25, 0.1], [0.28, -0.18]]) {
      p.drum(m.std("#1d2316"), x * g.width, z * g.depth, 0.06, 0.02, 0.024);
      p.drum(line, x * g.width, z * g.depth, 0.012, 0.02, 1.3);
      p.box(m.std("#d2493a", { side: THREE.DoubleSide }), x * g.width, x * g.width + 0.32, 1.05, 1.28, z * g.depth - 0.004, z * g.depth + 0.004);
    }
    return;
  }
  const tennis = style === "tennis";
  block(m.std(tennis ? "#55795f" : "#4d6f8d", { roughness: 0.95 }), -w, w, -0.02, TOP - 0.004, -d, d);
  // The markings keep their proportions, as big as fits.
  const k = tennis ? Math.min((w * 2 - 0.4) / 10.97, (d * 2 - 0.6) / 23.77) : Math.min((w * 2 - 0.4) / 10, (d * 2 - 0.4) / 14);
  if (tennis) {
    const [x, z] = [5.485 * k, 11.885 * k];
    block(m.std("#3f6e9c", { roughness: 0.95 }), -x, x, TOP - 0.004, TOP, -z, z);
    frame(x, -z, z);
    for (const s of [-1, 1]) {
      rule(s * 4.115 * k - LINE / 2, s * 4.115 * k + LINE / 2, -z, z);
      rule(-4.115 * k, 4.115 * k, s * 6.4 * k - LINE / 2, s * 6.4 * k + LINE / 2);
    }
    rule(-LINE / 2, LINE / 2, -6.4 * k, 6.4 * k);
    const net = m.std("#dfe3e2", { transparent: true, opacity: 0.45, depthWrite: false });
    block(net, -x - 0.3, x + 0.3, 0.05, 0.9, -0.008, 0.008);
    block(line, -x - 0.3, x + 0.3, 0.88, 0.95, -0.014, 0.014);
    for (const s of [-1, 1]) block(iron, s * (x + 0.3) - 0.04, s * (x + 0.3) + 0.04, 0, 1.05, -0.04, 0.04);
  } else {
    const [x, z] = [5 * k, 7 * k];
    block(m.std("#b4633f", { roughness: 0.95 }), -x, x, TOP - 0.004, TOP, -z, z);
    frame(x, -z, z);
    rule(-x, x, -LINE / 2, LINE / 2);
    for (const s of [-1, 1]) {
      const end = s * z;
      for (const sx of [-1, 1]) rule(sx * 1.8 * k - LINE / 2, sx * 1.8 * k + LINE / 2, Math.min(end, end - s * 4 * k), Math.max(end, end - s * 4 * k));
      rule(-1.8 * k, 1.8 * k, end - s * 4 * k - LINE / 2, end - s * 4 * k + LINE / 2);
      block(iron, -0.07, 0.07, 0, 2.9, end - 0.07, end + 0.07);
      block(iron, -0.05, 0.05, 2.75, 2.87, Math.min(end, end - s * 0.75), Math.max(end, end - s * 0.75));
      block(line, -0.8, 0.8, 2.6, 3.5, end - s * 0.75 - 0.02, end - s * 0.75 + 0.02);
      const hoop = new THREE.TorusGeometry(0.23, 0.014, 8, 28).rotateX(Math.PI / 2);
      p.add(m.std("#d2602f"), turned ? hoop.translate(end - s * 1.02, 2.9, 0) : hoop.translate(0, 2.9, end - s * 1.02));
    }
  }
}

function gardenWall(g: Extract<GardenThing, { kind: "garden_wall" }>, p: Pieces, group: THREE.Group, m: ThingMaterials, iron: THREE.Material) {
  const style = groundStyle(g) as (typeof GROUND_STYLES)["garden_wall"][number];
  const h = GARDEN_WALL_HEIGHT[style];
  const w = g.width / 2;
  const t = Math.min(g.depth, style === "hedge" ? 1.2 : style === "fence" || style === "railings" ? 0.12 : 0.6) / 2;
  if (style === "hedge") {
    const own = Math.max(t, 0.25);
    if (m.planting) {
      // Clipped where it stands in the plan, then brought into this one's own frame.
      const hedge = m.planting.hedges([rectToPolygon({ minX: -w, maxX: w, minY: -own, maxY: own })], h, m.moving, g.id);
      group.add(hedge);
    } else p.box(m.std("#86a06c", { roughness: 1 }), -w, w, 0, h, -own, own);
    return handle(group, g.width, h, own * 2);
  }
  if (style === "brick" || style === "stone" || style === "render") {
    const face = m.facing(style === "render" ? "white_render" : style);
    p.box(face, -w, w, 0, h, -t, t);
    p.box(m.stone, -w - 0.03, w + 0.03, h, h + 0.07, -t - 0.04, t + 0.04);
    if (style !== "render") {
      const n = Math.max(1, Math.round(g.width / 3));
      for (let i = 0; i <= n; i++) {
        const x = -w + 0.2 + ((g.width - 0.4) * i) / n;
        p.box(face, x - 0.2, x + 0.2, 0, h + 0.1, -t - 0.07, t + 0.07);
        p.box(m.stone, x - 0.24, x + 0.24, h + 0.1, h + 0.17, -t - 0.11, t + 0.11);
      }
    }
    return;
  }
  const n = Math.max(1, Math.round(g.width / 1.8));
  if (style === "fence") {
    for (let i = 0; i <= n; i++) {
      const x = -w + 0.05 + ((g.width - 0.1) * i) / n;
      p.box(m.timber, x - 0.05, x + 0.05, 0, h + 0.05, -0.05, 0.05);
    }
    for (let y = 0.1; y + 0.13 <= h; y += 0.155) p.box(m.timber, -w, w, y, y + 0.13, 0.02, 0.045);
    return;
  }
  for (let i = 0; i <= n; i++) {
    const x = -w + 0.03 + ((g.width - 0.06) * i) / n;
    p.box(iron, x - 0.028, x + 0.028, 0, h + 0.06, -0.028, 0.028);
    p.add(iron, new THREE.SphereGeometry(0.045, 12, 8).translate(x, h + 0.09, 0));
  }
  for (const y of [0.12, h - 0.18]) p.box(iron, -w, w, y, y + 0.035, -0.014, 0.014);
  const bars = Math.max(1, Math.round(g.width / 0.12));
  for (let i = 1; i < bars; i++) {
    const x = -w + (g.width * i) / bars;
    p.box(iron, x - 0.008, x + 0.008, 0.06, h, -0.008, 0.008);
    p.add(iron, new THREE.ConeGeometry(0.016, 0.07, 5).translate(x, h + 0.03, 0));
  }
}

const PLAIN_TREE: Record<Specimen, string> = { broadleaf: "#7f9467", blossom: "#e8b7c4", cypress: "#5d7a52", olive: "#9aa587", palm: "#7d9a55" };
const PLAIN_BED = ["#8d78c4", "#f3efe4", "#d97f9b", "#e8bf55", "#7d9560"];

/** A tree in rounded shapes, for machines with no graphics card. */
function plainTree(style: Specimen, r: number, m: ThingMaterials): THREE.Group {
  const p = new Pieces();
  const [leaf, stem] = [m.std(PLAIN_TREE[style], { roughness: 1 }), m.std("#4b443c")];
  if (style === "cypress") p.add(leaf, new THREE.SphereGeometry(1, 16, 14).scale(r, r * 3.4, r).translate(0, r * 3.6, 0));
  else if (style === "palm") {
    p.drum(stem, 0, 0, 0.13, 0, r * 2.2, 0.09, 10);
    for (let i = 0; i < 11; i++) p.add(leaf, new THREE.ConeGeometry(r * 0.13, r * 1.05, 4).scale(1, 1, 0.3).rotateZ(-1.9).translate(r * 0.5, r * 2.12, 0).rotateY((i / 11) * Math.PI * 2));
  } else {
    p.drum(stem, 0, 0, 0.1, 0, r * 1.4, 0.07, 8);
    for (const [x, y, z, k] of [[0, 1.6, 0, 0.8], [0.45, 1.35, 0.2, 0.55], [-0.4, 1.4, 0.3, 0.58], [0, 1.35, -0.45, 0.55]]) p.add(leaf, new THREE.SphereGeometry(r * k, 18, 12).translate(x * r, y * r, z * r));
  }
  const group = new THREE.Group();
  p.into(group);
  return group;
}

/** What grows in a bed someone made, in its own frame. */
function bedSpots(style: (typeof GROUND_STYLES)["flower_bed"][number], width: number, depth: number): BedSpot[] {
  const rnd = random(641);
  const spots: BedSpot[] = [];
  // Rows for clipped box and lavender, drifts for the rest; no more plants in a big bed than can be drawn well.
  const gap = Math.max(style === "clipped" ? 0.62 : 0.27, Math.sqrt((width * depth) / 420));
  const [nx, ny] = [Math.max(1, Math.floor(width / gap)), Math.max(1, Math.floor(depth / gap))];
  for (let i = 0; i < nx; i++)
    for (let j = 0; j < ny; j++) {
      const loose = style === "clipped" || style === "lavender" ? 0.05 : 0.7;
      const x = ((i + 0.5) / nx - 0.5) * width + (rnd() - 0.5) * gap * loose;
      const y = ((j + 0.5) / ny - 0.5) * depth + (rnd() - 0.5) * gap * loose;
      if (style === "clipped") spots.push({ kind: "shrub", x, y, size: gap * 0.46, tone: 2 });
      else if (style === "lavender") spots.push({ kind: "flower", x, y, size: 0.34 + rnd() * 0.08, tone: 0 });
      else if (style === "roses") spots.push(rnd() < 0.18 ? { kind: "shrub", x, y, size: 0.24 + rnd() * 0.08, tone: 1 } : { kind: "flower", x, y, size: 0.3 + rnd() * 0.16, tone: rnd() < 0.75 ? 2 : 1 });
      else spots.push(rnd() < 0.14 ? { kind: "shrub", x, y, size: 0.24 + rnd() * 0.14, tone: Math.floor(rnd() * 4) } : { kind: rnd() < 0.2 ? "grasses" : "flower", x, y, size: 0.26 + rnd() * 0.2, tone: Math.floor(Math.abs(Math.sin(x * 1.3) + Math.cos(y * 2)) * 2) % 4 });
    }
  return spots;
}

/** The ground each covers, for keeping the automatic planting off it. */
export const thingRects = (things: readonly GardenThing[]) => things.map(groundRect);
