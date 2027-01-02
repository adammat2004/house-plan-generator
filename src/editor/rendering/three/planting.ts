import * as THREE from "three";
import { streetward } from "@/domain/exterior/plotLay";
import { OPPOSITE_SIDE, SIDE_NORMAL } from "@/domain/geometry/outline";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { pointInPolygon, type MultiPolygon } from "@/domain/geometry/polygons";
import type { Garden } from "../scene/garden";
import type { Rect } from "@/domain/geometry/vector";
import type { GROUND_STYLES } from "@/domain/exterior/catalog";
import { flowerGeometry, gardenBeds, grassesGeometry, plantBeds, type BedSpot } from "./beds";
import { fieldEdges, type Fields } from "./countryside";
import { CUTOUT_LAYER } from "./picture";
import { random } from "./materialTextures";

/**
 * The garden's planting in 3D: trees and hedges made of small cards of
 * leaves, and a lawn of grass blades. Everything is drawn and placed here
 * from fixed random sequences, so a garden looks the same each time, and
 * none of it can be clicked: the house behind it can.
 */

type RGB = [number, number, number];

/** A tree someone chose. */
export type Specimen = (typeof GROUND_STYLES)["tree"][number];

const LEAF = 1024;
const BARK = "#6a5d4f";
/** Blades of grass are planted this densely, tufts per m², up to a limit for big plots. */
const TUFTS = 70;
const TUFT_LIMIT = 42000;

/** A spray of leaves: what they look like, and (in white) their shape. */
function leafTextures(): { map: THREE.Texture; alphaMap: THREE.Texture; dense: THREE.Texture; spray: THREE.Texture; sprayShape: THREE.Texture } | null {
  if (typeof document === "undefined") return null;
  const make = () => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = LEAF;
    return canvas.getContext("2d");
  };
  const [colour, shape, dense, spray, sprayShape] = [make(), make(), make(), make(), make()];
  if (!colour || !shape || !dense || !spray || !sprayShape) return null;
  const rnd = random(211);
  colour.fillStyle = "#6f8350";
  colour.fillRect(0, 0, LEAF, LEAF);
  shape.fillStyle = "#000";
  shape.fillRect(0, 0, LEAF, LEAF);
  spray.fillStyle = "#6f8350";
  spray.fillRect(0, 0, LEAF, LEAF);
  sprayShape.fillStyle = "#000";
  sprayShape.fillRect(0, 0, LEAF, LEAF);
  dense.fillStyle = "#36452a";
  dense.fillRect(0, 0, LEAF, LEAF);
  const outline = (g: CanvasRenderingContext2D, l: number, w: number) => {
    g.beginPath();
    g.moveTo(0, 0);
    g.bezierCurveTo(l * 0.25, -w, l * 0.7, -w * 0.8, l, 0);
    g.bezierCurveTo(l * 0.7, w * 0.8, l * 0.25, w, 0, 0);
  };
  const paint = (g: CanvasRenderingContext2D, l: number, w: number, tone: number) => {
    outline(g, l, w);
    const light = 40 + tone * 16;
    g.fillStyle = `hsl(${84 + tone * 14} ${27 + tone * 8}% ${light}%)`;
    g.fill();
    // One half of the leaf catches less light, either side of its rib.
    g.save();
    g.clip();
    g.fillStyle = "rgba(20, 34, 10, 0.2)";
    g.fillRect(0, 0, l, w * 2);
    g.restore();
    g.strokeStyle = "rgba(226, 232, 180, 0.35)";
    g.lineWidth = 1.2;
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(l, 0);
    g.stroke();
  };
  const at = (g: CanvasRenderingContext2D, x: number, y: number, angle: number, draw: () => void) => {
    g.save();
    g.translate(x, y);
    g.rotate(angle);
    draw();
    g.restore();
  };
  const c = LEAF / 2;
  // Leaves lie every way, thinning towards the card's edge so cards don't read as squares.
  for (let i = 0; i < 620; i++) {
    const l = 44 + rnd() * 30;
    const w = l * (0.24 + rnd() * 0.1);
    const out = Math.sqrt(rnd()) * c;
    const turn = rnd() * Math.PI * 2;
    if (out + l > c || rnd() < (out / c) ** 2 * 1.1) continue;
    const [x, y, angle, tone] = [c + Math.cos(turn) * out, c + Math.sin(turn) * out, rnd() * 6.3, rnd() * 1.1 - 0.4 + i / 1100];
    at(colour, x, y, angle, () => paint(colour, l, w, tone));
    at(shape, x, y, angle, () => {
      outline(shape, l, w);
      shape.fillStyle = "#fff";
      shape.fill();
    });
  }
  // A tree's leaves are bigger and grow along twigs that fork out from a branch, with the light showing between.
  const both = (x: number, y: number, angle: number, l: number, w: number, tone: number) => {
    at(spray, x, y, angle, () => paint(spray, l, w, tone));
    at(sprayShape, x, y, angle, () => {
      outline(sprayShape, l, w);
      sprayShape.fillStyle = "#fff";
      sprayShape.fill();
    });
  };
  for (let i = 0; i < 17; i++) {
    const out = (i % 3) * 0.14 * c;
    let [angle, x, y] = [i * 2.4 + rnd() * 0.5, c, c];
    [x, y] = [c + Math.cos(angle) * out, c + Math.sin(angle) * out];
    const long = c * (0.5 + rnd() * 0.36) - out * 0.4;
    const bend = (rnd() - 0.5) * 0.12;
    const steps = Math.round(long / 34);
    const shade = rnd() * 0.7 - 0.5;
    for (let k = 0; k < steps; k++) {
      const [nx, ny] = [x + Math.cos(angle) * 34, y + Math.sin(angle) * 34];
      for (const [g, ink] of [[spray, "#6b5f42"], [sprayShape, "#fff"]] as const) {
        g.strokeStyle = ink;
        g.lineWidth = 7 - (k / steps) * 4;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(nx, ny);
        g.stroke();
      }
      [x, y, angle] = [nx, ny, angle + bend];
      for (const side of k === steps - 1 ? [0] : [-1, 1]) {
        const l = (78 + rnd() * 34) * (1 - (k / steps) * 0.25);
        if (Math.hypot(x - c, y - c) + l * 0.8 < c) both(x, y, angle + side * (0.75 + rnd() * 0.45), l, l * (0.3 + rnd() * 0.08), shade + rnd() * 0.7);
      }
    }
  }
  // And a solid mass of them, for the inside of a hedge.
  for (let i = 0; i < 2200; i++) {
    const [x, y, angle, l, tone] = [rnd() * LEAF, rnd() * LEAF, rnd() * 6.3, 36 + rnd() * 22, rnd() - 0.75];
    for (const dx of [-LEAF, 0, LEAF]) for (const dy of [-LEAF, 0, LEAF]) if (x + dx > -60 && x + dx < LEAF + 60 && y + dy > -60 && y + dy < LEAF + 60) at(dense, x + dx, y + dy, angle, () => paint(dense, l, l * 0.24, tone));
  }
  const texture = (g: CanvasRenderingContext2D, srgb: boolean) => {
    const t = new THREE.CanvasTexture(g.canvas);
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = 4;
    return t;
  };
  const solid = texture(dense, true);
  solid.wrapS = solid.wrapT = THREE.RepeatWrapping;
  return { map: texture(colour, true), alphaMap: texture(shape, false), dense: solid, spray: texture(spray, true), sprayShape: texture(sprayShape, false) };
}

/** Adds one square card of leaves: where it is, which way it faces, the way light should fall on it and its shade. */
class Cards {
  readonly position: number[] = [];
  readonly normal: number[] = [];
  readonly uv: number[] = [];
  readonly color: number[] = [];
  readonly index: number[] = [];
  private readonly q = new THREE.Quaternion();
  private readonly z = new THREE.Vector3(0, 0, 1);
  private readonly v = new THREE.Vector3();

  add(at: THREE.Vector3, facing: THREE.Vector3, light: THREE.Vector3, size: number, spin: number, tint: RGB) {
    const base = this.position.length / 3;
    this.q.setFromUnitVectors(this.z, facing);
    const [c, s] = [Math.cos(spin) * size, Math.sin(spin) * size];
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      this.v.set((x * c - y * s) / 2, (x * s + y * c) / 2, 0).applyQuaternion(this.q).add(at);
      this.position.push(this.v.x, this.v.y, this.v.z);
      this.normal.push(light.x, light.y, light.z);
      this.uv.push((x + 1) / 2, (y + 1) / 2);
      this.color.push(...tint);
    }
    this.index.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.position, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.normal, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.color, 3));
    g.setIndex(this.index);
    return g;
  }
}

const onSphere = (rnd: () => number, out: THREE.Vector3) => {
  const y = rnd() * 2 - 1;
  const a = rnd() * Math.PI * 2;
  const r = Math.sqrt(1 - y * y);
  return out.set(Math.cos(a) * r, y, Math.sin(a) * r);
};

/** A kind of tree: its crown's half-width and half-height, the height of its middle, how many clumps of leaf make it, and its green. */
interface TreeForm {
  seed: number;
  wide: number;
  tall: number;
  middle: number;
  clumps: number;
  /** Below 1 the crown is widest low down, above it high up. */
  shoulder: number;
  tint: RGB;
}

const TREES: TreeForm[] = [
  // Broad and domed, like an oak; upright and light, like a birch; rounded, like a maple; low and spreading, like an apple.
  { seed: 401, wide: 1.02, tall: 0.82, middle: 2.05, clumps: 22, shoulder: 0.85, tint: [1, 1, 0.96] },
  { seed: 419, wide: 0.72, tall: 1.28, middle: 2.3, clumps: 24, shoulder: 0.7, tint: [1.12, 1.1, 0.82] },
  { seed: 431, wide: 0.9, tall: 1, middle: 2.15, clumps: 20, shoulder: 1.05, tint: [0.9, 0.96, 0.9] },
  { seed: 443, wide: 1.08, tall: 0.62, middle: 1.75, clumps: 19, shoulder: 1, tint: [1.02, 1.04, 1] },
];

/** The trees people choose, and how their leaves are tinted; a palm is drawn on its own. */
const SPECIMENS: Record<Exclude<Specimen, "palm">, { form: TreeForm; colour: RGB }> = {
  broadleaf: { form: TREES[0], colour: [0.94, 0.93, 0.84] },
  blossom: { form: { seed: 457, wide: 1.02, tall: 0.72, middle: 1.7, clumps: 22, shoulder: 0.95, tint: [1, 1, 1] }, colour: [2.5, 1.45, 2.7] },
  cypress: { form: { seed: 461, wide: 0.92, tall: 3.3, middle: 3.75, clumps: 44, shoulder: 0.6, tint: [1, 1, 1] }, colour: [0.62, 0.72, 0.6] },
  olive: { form: { seed: 463, wide: 1, tall: 0.78, middle: 1.75, clumps: 20, shoulder: 1, tint: [1, 1, 1] }, colour: [1.05, 1.08, 1.3] },
};

/** A palm about 1 across the radius: a slim curved stem and a head of arching fronds. */
function palmGeometry(): { leaves: THREE.BufferGeometry; wood: THREE.BufferGeometry } {
  const rnd = random(467);
  const HEAD = 2.5;
  const bend = (y: number) => 0.16 * (y / HEAD) ** 2;
  const rings: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 16; i++) {
    const [y0, y1] = [(HEAD * i) / 16, (HEAD * (i + 1)) / 16];
    const r = 0.085 - 0.035 * (i / 16);
    rings.push(new THREE.CylinderGeometry(r, r * 1.16, y1 - y0 + 0.01, 9, 1, true).translate(bend((y0 + y1) / 2), (y0 + y1) / 2, 0));
  }
  const position: number[] = [];
  const color: number[] = [];
  const index: number[] = [];
  const top = new THREE.Vector3(bend(HEAD), HEAD, 0);
  for (let f = 0; f < 26; f++) {
    const a = f * 2.4;
    const lift = 0.75 - (f / 26) * 1.1;
    const long = 0.95 + rnd() * 0.15;
    const [cx, cz] = [Math.cos(a), Math.sin(a)];
    const rib = (t: number) => new THREE.Vector3(top.x + cx * long * t * (1 - 0.12 * t), top.y + lift * t * long - 0.95 * t * t * long, top.z + cz * long * t * (1 - 0.12 * t));
    const shade = 0.75 + rnd() * 0.35;
    // Leaflets either side of the rib, drooping, longest halfway along.
    for (let i = 1; i < 22; i++) {
      const t = i / 22;
      const at = rib(t);
      const reach = 0.3 * Math.sin(Math.PI * Math.min(1, t * 0.9 + 0.12)) + 0.03;
      for (const side of [-1, 1]) {
        const base = position.length / 3;
        const tip = new THREE.Vector3(at.x - cz * side * reach + cx * reach * 0.5, at.y - reach * 0.45, at.z + cx * side * reach + cz * reach * 0.5);
        position.push(at.x - cx * 0.018, at.y, at.z - cz * 0.018, at.x + cx * 0.018, at.y, at.z + cz * 0.018, tip.x, tip.y, tip.z);
        for (const k of [0.8, 0.8, 1.15]) color.push(0.27 * k * shade, 0.4 * k * shade, 0.16 * k * shade);
        index.push(base, base + 1, base + 2);
      }
    }
  }
  const leaves = new THREE.BufferGeometry();
  leaves.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  leaves.setAttribute("normal", new THREE.Float32BufferAttribute(position.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  leaves.setAttribute("color", new THREE.Float32BufferAttribute(color, 3));
  leaves.setIndex(index);
  return { leaves, wood: mergeGeometries(rings)! };
}

/** A tree with a canopy about 1 across the radius, on a stem: leaves and wood apart. */
function treeGeometry(form: TreeForm, cards: number): { leaves: THREE.BufferGeometry; wood: THREE.BufferGeometry } {
  const rnd = random(form.seed);
  const out = new Cards();
  const middle = new THREE.Vector3((rnd() - 0.5) * 0.16, form.middle, (rnd() - 0.5) * 0.16);
  // Clumps of leaf all through the crown, each on a branch of its own, no two sides alike.
  const clumps: Array<{ at: THREE.Vector3; r: number }> = [{ at: middle.clone(), r: 0.5 * form.wide }];
  for (let i = 0; i < form.clumps; i++) {
    const a = i * 2.4 + rnd() * 0.7;
    const up = -0.92 + (i / (form.clumps - 1)) * 1.84;
    const girth = Math.sqrt(1 - Math.abs(up) ** 2.3 * 0.94) * (up > 0 ? form.shoulder : 1);
    const reach = girth * form.wide * (0.42 + rnd() * 0.42);
    clumps.push({ at: new THREE.Vector3(middle.x + Math.cos(a) * reach, middle.y + up * form.tall * (0.86 + rnd() * 0.16), middle.z + Math.sin(a) * reach), r: 0.2 + rnd() * 0.17 });
  }
  const [dir, at, facing, light] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const reach3 = new THREE.Vector3(form.wide, form.tall, form.wide);
  // Fewer cards, bigger ones: a far tree is as full as a near one.
  const size = 0.36 * Math.min(1.5, Math.sqrt(1000 / cards));
  const area = clumps.reduce((sum, c) => sum + c.r * c.r, 0);
  for (const clump of clumps) {
    const n = Math.round((cards * clump.r * clump.r) / area);
    const warm = rnd() - 0.5;
    for (let i = 0; i < n; i++) {
      onSphere(rnd, dir);
      const depth = 0.62 + 0.38 * Math.sqrt(rnd());
      at.copy(dir).multiplyScalar(clump.r * depth).add(clump.at);
      onSphere(rnd, facing).multiplyScalar(0.75).add(dir).normalize();
      // Leaves inside the crown and under it are in shade.
      const outer = Math.min(1, light.copy(at).sub(middle).divide(reach3).length() / 0.92);
      light.normalize().multiplyScalar(0.55).addScaledVector(dir, 0.6);
      light.y += 0.25;
      light.normalize();
      const k = (0.38 + 0.62 * outer * outer) * (0.8 + 0.2 * (dir.y * 0.5 + 0.5)) * (0.86 + rnd() * 0.28);
      out.add(at, facing, light, size * (0.8 + rnd() * 0.4), rnd() * Math.PI * 2, [k * (1 + warm * 0.12) * form.tint[0], k * form.tint[1], k * (0.92 - warm * 0.1) * form.tint[2]]);
    }
  }
  const limbs: THREE.BufferGeometry[] = [];
  const limb = (a: THREE.Vector3, b: THREE.Vector3, r0: number, r1: number) => {
    const g = new THREE.CylinderGeometry(r1, r0, a.distanceTo(b), 7, 1, true);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()));
    g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    limbs.push(g);
  };
  // A stem that leans a little and carries on up through the crown, with branches leaving it below their leaves.
  const foot = new THREE.Vector3(0, 0.14, 0);
  const knee = new THREE.Vector3((rnd() - 0.5) * 0.1, (middle.y - form.tall) * 0.75 + 0.1, (rnd() - 0.5) * 0.1);
  const top = middle.clone().setY(middle.y + form.tall * 0.5);
  limb(new THREE.Vector3(0, -0.05, 0), foot, 0.12, 0.078);
  limb(foot, knee, 0.078, 0.062);
  limb(knee, top, 0.062, 0.016);
  const from = new THREE.Vector3();
  for (const clump of clumps.slice(1)) {
    const t = Math.min(0.9, Math.max(0, (clump.at.y - 0.55 * Math.hypot(clump.at.x, clump.at.z) - 0.25 - knee.y) / (top.y - knee.y)));
    limb(from.copy(knee).lerp(top, t), clump.at, 0.034 - t * 0.016, 0.009);
  }
  return { leaves: out.geometry(), wood: mergeGeometries(limbs)! };
}

/** Hedgerow: a rough, upright bush about 1 across and 1 high, light enough to draw by the hundred. */
function bushGeometry(): THREE.BufferGeometry {
  const rnd = random(919);
  const out = new Cards();
  const [dir, at, facing, light] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let i = 0; i < 46; i++) {
    onSphere(rnd, dir);
    at.set(dir.x * 0.62, 0.5 + dir.y * 0.5, dir.z * 0.62).multiplyScalar(0.8 + rnd() * 0.3);
    onSphere(rnd, facing).multiplyScalar(0.7).add(dir).normalize();
    light.copy(dir).setY(dir.y + 0.4).normalize();
    const k = (0.5 + 0.5 * Math.min(1, Math.max(0, at.y))) * (0.8 + rnd() * 0.3);
    out.add(at, facing, light, 0.75 + rnd() * 0.3, rnd() * 6.3, [k, k, k * 0.9]);
  }
  return out.geometry();
}

/** A shrub 1 in radius, sitting on the ground: a loose dome of leaves. */
function shrubGeometry(seed: number): THREE.BufferGeometry {
  const rnd = random(seed);
  const out = new Cards();
  const [dir, at, facing, light] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const bumps = Array.from({ length: 6 }, () => onSphere(rnd, new THREE.Vector3()));
  for (let i = 0; i < 210; i++) {
    onSphere(rnd, dir);
    dir.y = Math.abs(dir.y) * 1.05 - 0.2;
    const bump = Math.max(...bumps.map((b) => b.dot(dir)));
    const depth = (0.45 + 0.4 * Math.sqrt(rnd())) * (0.82 + 0.3 * Math.max(0, bump));
    at.copy(dir).multiplyScalar(depth);
    at.y += 0.42;
    onSphere(rnd, facing).multiplyScalar(0.8).add(dir).normalize();
    light.copy(dir).setY(dir.y + 0.45).normalize();
    const k = (0.4 + 0.6 * Math.min(1, depth / 0.8)) * (0.62 + 0.38 * Math.min(1, at.y)) * (0.85 + rnd() * 0.3);
    out.add(at, facing, light, 0.5 + rnd() * 0.22, rnd() * 6.3, [k, k, k * 0.92]);
  }
  return out.geometry();
}

const SHRUB = ["#ffffff", "#c9d6a8", "#aebf9a", "#e6d79c"];
const PETAL = ["#8d78c4", "#f3efe4", "#d97f9b", "#e8bf55"];
const FOLIAGE = ["#7d9560", "#73905a", "#6b8a55", "#839a5c"];
const STRAW = ["#a9a871", "#8f9f66", "#b3a774", "#94a46f"];

/** One tuft: a few bent blades, each a slim pointed strip. */
function tuftGeometry(): THREE.BufferGeometry {
  const rnd = random(307);
  const position: number[] = [];
  const color: number[] = [];
  const index: number[] = [];
  for (let i = 0; i < 7; i++) {
    const a = rnd() * Math.PI * 2;
    const [x, z] = [(rnd() - 0.5) * 0.13, (rnd() - 0.5) * 0.13];
    const h = 0.035 + rnd() * 0.04;
    const w = 0.0035 + rnd() * 0.002;
    const lean = 0.012 + rnd() * 0.028;
    const [cx, cz] = [Math.cos(a), Math.sin(a)];
    const base = position.length / 3;
    position.push(x - cz * w, 0, z + cx * w, x + cz * w, 0, z - cx * w, x + cx * lean, h, z + cz * lean);
    const k = 0.9 + rnd() * 0.3;
    for (const v of [0.62, 0.62, 1.3]) color.push(v * k, v * k, v * k * 0.94);
    index.push(base, base + 1, base + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  // Lit as the lawn they stand on is, so they blend into it.
  g.setAttribute("normal", new THREE.Float32BufferAttribute(position.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(color, 3));
  g.setIndex(index);
  return g;
}

/** Both sides of a leaf take the light its normal says, rather than the back being lit from behind. */
function evenSided<M extends THREE.Material>(material: M): M {
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace("#include <normal_fragment_begin>", "vec3 normal = normalize( vNormal );\nvec3 nonPerturbedNormal = normal;\nfloat faceDirection = 1.0;");
  };
  material.customProgramCacheKey = () => "even-sided";
  return material;
}

const NONE = () => {};

/** Trees are drawn together with those in the same square of this size, m. */
const STAND = 50;

function plantStand(mesh: THREE.InstancedMesh) {
  let n = 0;
  for (const tree of mesh.userData.stand as THREE.Group[]) {
    if (!tree.visible) continue;
    tree.updateMatrix();
    mesh.setMatrixAt(n++, tree.matrix);
  }
  mesh.count = n;
  mesh.instanceMatrix.needsUpdate = true;
}

/** Draws just the trees that are showing. Call after hiding or showing any. */
export function syncTrees(house: THREE.Object3D) {
  for (const o of house.children) if (o.userData.stand) plantStand(o as THREE.InstancedMesh);
}

/** The shapes and materials of the planting, made once per owner and shared by every garden it draws. */
export class Planting {
  private readonly leaves: ReturnType<typeof leafTextures>;
  private readonly trees: Array<ReturnType<typeof treeGeometry>>;
  private readonly farTrees: Array<ReturnType<typeof treeGeometry>>;
  private readonly tuft = tuftGeometry();
  private readonly leaf: THREE.MeshStandardMaterial;
  /** A tree's leaves, bigger than a shrub's. */
  private readonly crown: THREE.MeshStandardMaterial;
  private readonly hedgeLeaf: THREE.MeshStandardMaterial;
  private readonly hedgeCore: THREE.MeshStandardMaterial;
  private readonly bush: THREE.BufferGeometry;
  private readonly shrubs = [907, 911].map(shrubGeometry);
  private readonly grasses = grassesGeometry();
  private readonly flower = flowerGeometry();
  private readonly soil = new THREE.MeshStandardMaterial({ color: "#5a4a3b", roughness: 1 });
  private readonly petal = evenSided(new THREE.MeshStandardMaterial({ color: "#ffffff", vertexColors: true, roughness: 0.7, side: THREE.DoubleSide }));
  private readonly wood = new THREE.MeshStandardMaterial({ color: BARK, roughness: 0.95 });
  private readonly blade = evenSided(new THREE.MeshStandardMaterial({ color: "#ffffff", vertexColors: true, roughness: 0.9, side: THREE.DoubleSide }));

  constructor() {
    this.leaves = leafTextures();
    this.trees = TREES.map((form) => treeGeometry(form, 1000));
    this.farTrees = TREES.slice(0, 3).map((form) => treeGeometry(form, 220));
    this.bush = bushGeometry();
    const cards = (color: string, big = false) =>
      evenSided(
        new THREE.MeshStandardMaterial({
          color,
          vertexColors: true,
          roughness: 0.75,
          side: THREE.DoubleSide,
          ...(this.leaves ? { map: big ? this.leaves.spray : this.leaves.map, alphaMap: big ? this.leaves.sprayShape : this.leaves.alphaMap, alphaTest: 0.4 } : {}),
        }),
      );
    this.leaf = cards("#efeed6");
    this.crown = cards("#efeed6", true);
    this.hedgeLeaf = cards("#d2d8b4");
    this.hedgeCore = new THREE.MeshStandardMaterial({ color: "#aebd90", roughness: 1, map: this.leaves?.dense ?? null });
    for (const m of [this.leaf, this.crown, this.hedgeLeaf, this.hedgeCore, this.wood, this.blade, this.soil, this.petal]) m.userData.sharedAsset = true;
  }

  /** Marks a mesh as planting: shared, not to be clicked, and cut out where it's leaves. */
  private plant<T extends THREE.Mesh>(mesh: T, cutout = false): T {
    mesh.userData.sharedAsset = true;
    mesh.raycast = NONE;
    if (cutout) {
      mesh.userData.cutout = true;
      mesh.layers.enable(CUTOUT_LAYER);
    }
    return mesh;
  }

  /** Where one of the plot's own trees stands, `userData.tree` and all: hide it there, and `syncTrees` stops drawing it. */
  tree(i: number, { x, y, r }: { x: number; y: number; r: number }): THREE.Group {
    const tree = new THREE.Group();
    tree.position.set(x, 0, -y);
    tree.rotation.y = i * 2.4;
    tree.scale.set(r, r * (0.98 + ((i * 7) % 5) * 0.05), r);
    tree.userData.tree = true;
    tree.userData.form = i % this.trees.length;
    return tree;
  }

  /** Draws those trees: a big plot has hundreds, so those of a kind that stand near each other are drawn together. */
  stand(trees: readonly THREE.Group[]): THREE.InstancedMesh[] {
    const plots = new Map<string, THREE.Group[]>();
    for (const tree of trees) {
      const key = [tree.userData.form, Math.floor(tree.position.x / STAND), Math.floor(tree.position.z / STAND)].join();
      plots.set(key, [...(plots.get(key) ?? []), tree]);
    }
    return [...plots.values()].flatMap((of) => {
      const { leaves, wood } = this.trees[of[0].userData.form as number];
      return [[leaves, this.crown, true] as const, [wood, this.wood, false] as const].map(([geometry, material, cutout]) => {
        const mesh = this.plant(new THREE.InstancedMesh(geometry, material, of.length), cutout);
        mesh.castShadow = mesh.receiveShadow = true;
        mesh.userData.stand = of;
        plantStand(mesh);
        // Worked out while they're all there, so it holds whichever are hidden later.
        mesh.computeBoundingSphere();
        return mesh;
      });
    });
  }

  private readonly chosen = new Map<Specimen, { leaves: THREE.BufferGeometry; wood: THREE.BufferGeometry; leaf: THREE.Material }>();

  /** A tree someone chose, its crown `r` in radius; made the first time one like it is planted. */
  specimen(kind: Specimen, r: number): THREE.Group {
    let made = this.chosen.get(kind);
    if (!made) {
      if (kind === "palm") made = { ...palmGeometry(), leaf: this.petal };
      else {
        const { form, colour } = SPECIMENS[kind];
        const leaf = evenSided((kind === "cypress" ? this.leaf : this.crown).clone());
        leaf.color.setRGB(...colour);
        leaf.userData.sharedAsset = true;
        made = { ...treeGeometry(form, kind === "cypress" ? 2400 : 1300), leaf };
      }
      this.chosen.set(kind, made);
    }
    const group = new THREE.Group();
    const crown = this.plant(new THREE.Mesh(made.leaves, made.leaf), kind !== "palm");
    const stem = this.plant(new THREE.Mesh(made.wood, this.wood));
    for (const mesh of [crown, stem]) mesh.castShadow = mesh.receiveShadow = true;
    group.add(crown, stem);
    group.scale.setScalar(r);
    return group;
  }

  /** The hedges last clipped, by which they are: the plot's own, or one someone planted. */
  private readonly clipped = new Map<string, { key: string; cores: THREE.BufferGeometry[]; sprigs: THREE.BufferGeometry | null }>();
  private mown: { key: string; matrices: THREE.InstancedBufferAttribute; colours: THREE.InstancedBufferAttribute } | null = null;

  /**
   * Clipped hedges: a dark mass of leaf inside, with sprigs standing out of
   * its faces. `hold` keeps the last ones planted, for while the house is
   * being pulled about and drawn again at every step.
   */
  hedges(shapes: MultiPolygon, height: number, hold = false, which = ""): THREE.Object3D {
    const key = JSON.stringify([shapes, height]);
    let made = this.clipped.get(which);
    // One being pulled about itself is clipped again each time; the plot's wait.
    if (!made || (made.key !== key && !(hold && !which))) {
      for (const g of made ? [...made.cores, made.sprigs] : []) g?.dispose();
      this.clipped.set(which, (made = { key, ...this.clip(shapes, height) }));
    }
    const { cores, sprigs } = made;
    const group = new THREE.Group();
    for (const [geometry, material, cutout] of [...cores.map((g) => [g, this.hedgeCore, false] as const), ...(sprigs ? [[sprigs, this.hedgeLeaf, true] as const] : [])]) {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.castShadow = mesh.receiveShadow = true;
      group.add(this.plant(mesh, cutout));
    }
    return group;
  }

  private clip(shapes: MultiPolygon, height: number): { cores: THREE.BufferGeometry[]; sprigs: THREE.BufferGeometry | null } {
    const cores: THREE.BufferGeometry[] = [];
    const rnd = random(503);
    const out = new Cards();
    const [at, facing, light] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    const sprig = (x: number, y: number, z: number, nx: number, ny: number, nz: number) => {
      at.set(x + nx * 0.01, y + ny * 0.01, z + nz * 0.01);
      onSphere(rnd, facing).multiplyScalar(0.9);
      facing.x += nx;
      facing.y += ny;
      facing.z += nz;
      facing.normalize();
      light.set(nx * 0.9 + (rnd() - 0.5) * 0.5, ny * 0.9 + 0.3 + (rnd() - 0.5) * 0.3, nz * 0.9 + (rnd() - 0.5) * 0.5).normalize();
      const k = (0.62 + 0.38 * Math.min(1, y / height)) * (0.8 + rnd() * 0.36);
      out.add(at, facing, light, 0.24 + rnd() * 0.1, rnd() * 6.3, [k * (0.96 + rnd() * 0.12), k, k * 0.9]);
    };
    // Fewer sprigs per metre on a big plot, so its hedges cost no more than a small one's.
    const round = shapes.reduce((sum, p) => sum + [p.outer, ...p.holes].reduce((s, ring) => s + ring.reduce((l, a, i) => l + Math.hypot(ring[(i + 1) % ring.length].x - a.x, ring[(i + 1) % ring.length].y - a.y), 0), 0), 0);
    const density = 60 * Math.min(1, 170 / Math.max(round, 1));
    const top = height - 0.05;
    for (const polygon of shapes) {
      for (const ring of [polygon.outer, ...polygon.holes]) {
        ring.forEach((a, i) => {
          const b = ring[(i + 1) % ring.length];
          const length = Math.hypot(b.x - a.x, b.y - a.y);
          if (length < 0.01) return;
          // Outside is to the right of an outer ring's edges, and of a hole's too, as holes run the other way.
          const probe = { x: (a.x + b.x) / 2 + ((b.y - a.y) / length) * 0.02, y: (a.y + b.y) / 2 - ((b.x - a.x) / length) * 0.02 };
          const side = pointInPolygon(polygon, probe) ? -1 : 1;
          const [nx, ny] = [((b.y - a.y) / length) * side, (-(b.x - a.x) / length) * side];
          for (let k = Math.round(length * height * density); k > 0; k--) {
            const t = rnd();
            sprig(a.x + (b.x - a.x) * t, 0.04 + rnd() * (height - 0.06), -(a.y + (b.y - a.y) * t), nx, 0, -ny);
          }
        });
      }
      const xs = polygon.outer.map((p) => p.x);
      const ys = polygon.outer.map((p) => p.y);
      const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      const step = 1 / Math.sqrt(density);
      for (let x = x0 + step / 2; x < x1; x += step) {
        for (let y = y0 + step / 2; y < y1; y += step) {
          const p = { x: x + (rnd() - 0.5) * step, y: y + (rnd() - 0.5) * step };
          if (pointInPolygon(polygon, p)) sprig(p.x, top + rnd() * 0.05, -p.y, 0, 1, 0);
        }
      }
      const shape = new THREE.Shape(polygon.outer.map((p) => new THREE.Vector2(p.x, p.y)));
      shape.holes.push(...polygon.holes.map((h) => new THREE.Path(h.map((p) => new THREE.Vector2(p.x, p.y)))));
      const geometry = new THREE.ExtrudeGeometry(shape, { depth: top, bevelEnabled: false });
      geometry.rotateX(-Math.PI / 2);
      cores.push(geometry);
    }
    return { cores, sprigs: out.index.length ? out.geometry() : null };
  }

  private dug: { key: string; beds: MultiPolygon; soil: THREE.BufferGeometry[]; spots: BedSpot[] } | null = null;

  /** Where the beds are: `hold` keeps the last ones, as for hedges. */
  beds(site: Garden, built: readonly Rect[], hold = false): MultiPolygon {
    const key = JSON.stringify([site.plot, site.rear, site.lay.turn, site.lay.garden, site.lawn, built]);
    if (!this.dug || (!hold && this.dug.key !== key)) {
      this.dug?.soil.forEach((g) => g.dispose());
      const beds = gardenBeds(site, built);
      const soil = beds.map((bed) => {
        const shape = new THREE.Shape(bed.outer.map((p) => new THREE.Vector2(p.x, p.y)));
        shape.holes.push(...bed.holes.map((h) => new THREE.Path(h.map((p) => new THREE.Vector2(p.x, p.y)))));
        return new THREE.ExtrudeGeometry(shape, { depth: 0.035, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(0, -0.02, 0);
      });
      this.dug = { key, beds, soil, spots: plantBeds(beds, site) };
    }
    return this.dug.beds;
  }

  /** Soil, shrubs and flowers in the beds last asked for with `beds`. */
  flowerbeds(): THREE.Object3D {
    const group = new THREE.Group();
    if (!this.dug) return group;
    for (const g of this.dug.soil) {
      const mesh = this.plant(new THREE.Mesh(g, this.soil));
      mesh.receiveShadow = true;
      group.add(mesh);
    }
    group.add(this.plants(this.dug.spots));
    return group;
  }

  /** Shrubs, flowers and grasses where they grow. */
  plants(spots: readonly BedSpot[]): THREE.Object3D {
    const group = new THREE.Group();
    const set = (geometry: THREE.BufferGeometry, material: THREE.Material, of: BedSpot[], colours: string[], cutout = false) => {
      if (!of.length) return;
      const mesh = new THREE.InstancedMesh(geometry, material, of.length);
      const [m, c, turn] = [new THREE.Matrix4(), new THREE.Color(), new THREE.Matrix4()];
      of.forEach((s, i) => {
        // A plant's own turn and shade come from where it stands.
        const own = Math.abs(Math.sin(s.x * 91.7 + s.y * 47.3));
        const wide = s.size * (s.kind === "flower" ? 0.85 : 1);
        m.makeScale(wide, s.size * (s.kind === "shrub" ? 0.85 + own * 0.35 : 1), wide).premultiply(turn.makeRotationY(own * 40)).setPosition(s.x, 0.01, -s.y);
        mesh.setMatrixAt(i, m);
        mesh.setColorAt(i, c.set(colours[s.tone % colours.length]).multiplyScalar(0.88 + own * 0.2));
      });
      mesh.castShadow = mesh.receiveShadow = true;
      if (!cutout) mesh.userData.noOcclusion = true;
      group.add(this.plant(mesh, cutout));
    };
    this.shrubs.forEach((g, k) => set(g, this.leaf, spots.filter((s, i) => s.kind === "shrub" && i % 2 === k), SHRUB, true));
    const flowers = spots.filter((s) => s.kind === "flower");
    set(this.flower.green, this.petal, flowers, FOLIAGE);
    set(this.flower.heads, this.petal, flowers, PETAL);
    set(this.grasses, this.petal, spots.filter((s) => s.kind === "grasses"), STRAW);
    return group;
  }

  /** Blades of grass over the lawn, thinner on the ground the bigger it is. */
  grass(lawn: MultiPolygon, colour: string, hold = false): THREE.Object3D | null {
    const key = JSON.stringify([lawn, colour]);
    if (!this.mown || (!hold && this.mown.key !== key)) {
      const sown = this.sow(lawn, colour);
      this.mown = sown && { key, ...sown };
    }
    if (!this.mown) return null;
    const mesh = new THREE.InstancedMesh(this.tuft, this.blade, 0);
    mesh.instanceMatrix = this.mown.matrices;
    mesh.instanceColor = this.mown.colours;
    mesh.count = this.mown.matrices.count;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.userData.noOcclusion = true;
    return this.plant(mesh);
  }

  private sow(lawn: MultiPolygon, colour: string): { matrices: THREE.InstancedBufferAttribute; colours: THREE.InstancedBufferAttribute } | null {
    const boxes = lawn.map((polygon) => {
      const xs = polygon.outer.map((p) => p.x);
      const ys = polygon.outer.map((p) => p.y);
      return { polygon, x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
    });
    const area = boxes.reduce((sum, b) => sum + (b.x1 - b.x0) * (b.y1 - b.y0), 0);
    if (!(area > 0)) return null;
    const step = 1 / Math.sqrt(Math.min(TUFTS, TUFT_LIMIT / area));
    const rnd = random(601);
    const placed: number[] = [];
    for (const { polygon, x0, x1, y0, y1 } of boxes)
      for (let x = x0; x < x1; x += step)
        for (let y = y0; y < y1; y += step) {
          const p = { x: x + rnd() * step, y: y + rnd() * step };
          if (pointInPolygon(polygon, p)) placed.push(p.x, p.y);
        }
    const mesh = new THREE.InstancedMesh(this.tuft, this.blade, placed.length / 2);
    const matrix = new THREE.Matrix4();
    const base = new THREE.Color(colour);
    const c = new THREE.Color();
    for (let i = 0; i < placed.length / 2; i++) {
      const s = 0.8 + rnd() * 0.5;
      matrix.makeRotationY(rnd() * 6.3).scale(new THREE.Vector3(s, s, s)).setPosition(placed[i * 2], -0.02, -placed[i * 2 + 1]);
      mesh.setMatrixAt(i, matrix);
      const k = 0.88 + rnd() * 0.3;
      mesh.setColorAt(i, c.setRGB(base.r * k * (0.95 + rnd() * 0.16), base.g * k, base.b * k * 0.95));
    }
    return placed.length ? { matrices: mesh.instanceMatrix, colours: mesh.instanceColor! } : null;
  }

  private yonder: { key: string; sets: Array<{ geometry: THREE.BufferGeometry; material: THREE.Material; matrices: THREE.InstancedBufferAttribute; colours: THREE.InstancedBufferAttribute | null }> } | null = null;

  /** The fields' hedgerows and their trees, and stands of trees further off, so the garden sits in a countryside and not on an empty plain. */
  beyond(garden: Garden, fields: Fields, inStreet: (x: number, y: number) => boolean): THREE.Object3D {
    const key = JSON.stringify([garden.plot, garden.rear, garden.lay.turn]);
    if (this.yonder?.key !== key) this.yonder = { key, sets: this.sowFields(garden, fields, inStreet) };
    const group = new THREE.Group();
    for (const { geometry, material, matrices, colours } of this.yonder.sets) {
      const mesh = new THREE.InstancedMesh(geometry, material, 0);
      mesh.instanceMatrix = matrices;
      mesh.instanceColor = colours;
      mesh.count = matrices.count;
      mesh.frustumCulled = false;
      mesh.userData.noOcclusion = true;
      group.add(this.plant(mesh));
    }
    return group;
  }

  private sowFields(garden: Garden, fields: Fields, inStreet: (x: number, y: number) => boolean) {
    const { plot, rear } = garden;
    const rnd = random(701);
    const sets: NonNullable<Planting["yonder"]>["sets"] = [];
    const [cx, cy] = [(plot.minX + plot.maxX) / 2, (plot.minY + plot.maxY) / 2];
    const half = Math.max(plot.maxX - plot.minX, plot.maxY - plot.minY) / 2;
    // The way to the street, and the way the front of the house looks when that's another.
    const ways = [streetward(garden.lay), ...(garden.lay.turn ? [SIDE_NORMAL[OPPOSITE_SIDE[rear]]] : [])];
    // Across the street they stand further off, clear of where the house is looked at from.
    const inView = (x: number, y: number) =>
      ways.some((way) => {
        const facing = (x - cx) * way.x + (y - cy) * way.y;
        return facing > 0.2 * Math.hypot(x - cx, y - cy) && facing < half + 44;
      });
    const spots: THREE.Matrix4[][] = this.farTrees.map(() => []);
    const tree = (i: number, x: number, y: number, s: number) => {
      if (inView(x, y) || inStreet(x, y)) return;
      const m = new THREE.Matrix4().makeRotationY(rnd() * 6.3).scale(new THREE.Vector3(s, s * (0.9 + rnd() * 0.3), s));
      spots[i % spots.length].push(m.setPosition(x, -0.1 * s, -y));
    };
    const edges = fieldEdges(fields, inStreet);
    edges.trees.forEach((t, i) => tree(i * 7 + Math.floor(rnd() * 3), t.x, t.y, t.s));
    // Loose stands of a few in the fields' corners and beyond.
    let stand = { a: 0, d: 0 };
    for (let i = 0; i < 70; i++) {
      if (i % 7 === 0) stand = { a: rnd() * Math.PI * 2, d: half + 60 + rnd() * 110 };
      const a = stand.a + ((rnd() - 0.5) * 22) / stand.d;
      const d = stand.d + (rnd() - 0.5) * 9;
      tree(i, cx + Math.cos(a) * d, cy + Math.sin(a) * d, 2.2 + rnd() * 2.2);
    }
    const bushes = edges.bushes.filter((b) => !inView(b.x, b.y));
    if (bushes.length) {
      const mesh = new THREE.InstancedMesh(this.bush, this.hedgeLeaf, bushes.length);
      const [m, c, turn] = [new THREE.Matrix4(), new THREE.Color(), new THREE.Matrix4()];
      bushes.forEach((b, i) => {
        m.makeScale(b.s * 1.25, b.s * 1.45, b.s * 1.25).premultiply(turn.makeRotationY(rnd() * 6.3)).setPosition(b.x, -0.1, -b.y);
        mesh.setMatrixAt(i, m);
        const k = 0.8 + rnd() * 0.35;
        mesh.setColorAt(i, c.setRGB(k * (0.95 + rnd() * 0.2), k, k * 0.95));
      });
      sets.push({ geometry: this.bush, material: this.hedgeLeaf, matrices: mesh.instanceMatrix, colours: mesh.instanceColor });
    }
    this.farTrees.forEach(({ leaves, wood }, k) => {
      if (!spots[k].length) return;
      const mesh = new THREE.InstancedMesh(leaves, this.crown, spots[k].length);
      spots[k].forEach((m, i) => mesh.setMatrixAt(i, m));
      for (const [geometry, material] of [[leaves, this.crown], [wood, this.wood]] as const) sets.push({ geometry, material, matrices: mesh.instanceMatrix, colours: null });
    });
    return sets;
  }

  dispose() {
    for (const { leaves, wood } of [...this.trees, ...this.farTrees]) {
      leaves.dispose();
      wood.dispose();
    }
    for (const made of this.clipped.values()) for (const g of [...made.cores, made.sprigs]) g?.dispose();
    for (const { leaves, wood, leaf } of this.chosen.values()) {
      leaves.dispose();
      wood.dispose();
      if (leaf !== this.petal) leaf.dispose();
    }
    for (const g of [...this.shrubs, this.bush, this.grasses, this.flower.green, this.flower.heads]) g.dispose();
    this.dug?.soil.forEach((g) => g.dispose());
    this.tuft.dispose();
    for (const m of [this.leaf, this.crown, this.hedgeLeaf, this.hedgeCore, this.wood, this.blade, this.soil, this.petal]) m.dispose();
    for (const t of this.leaves ? [this.leaves.map, this.leaves.alphaMap, this.leaves.dense, this.leaves.spray, this.leaves.sprayShape] : []) t.dispose();
  }
}
