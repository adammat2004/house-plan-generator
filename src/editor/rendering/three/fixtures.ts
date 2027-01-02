import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Id, Point2, RoomFittings } from "@/domain/plan/types";
import type { InteriorStyle } from "@/domain/project/schema";

/**
 * The fitted parts that aren't boxes: taps, knobs, cup handles, reeded doors
 * and the crockery on open shelves. `interiorModel` says where each goes, in
 * plan space; here they get their shapes.
 */

type Metal = NonNullable<RoomFittings["metal"]>;
export type TapStyle = NonNullable<RoomFittings["tap"]>;

interface Placed {
  /** Where it's fixed, and the way it faces: out from the door, or over the sink. */
  at: Point2;
  facing: Point2;
  z: number;
  of?: Id;
}
export type Fixture = Placed &
  (
    | { kind: "tap"; style: TapStyle; metal: Metal }
    | { kind: "knob" | "cup"; metal: Metal }
    | { kind: "ribs"; width: number; height: number; colour?: string; style?: InteriorStyle }
    | { kind: "crockery"; n: number }
  );

type V3 = [number, number, number];
const turned = (points: Array<[number, number]>, sides = 24) => new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(Math.max(r, 1e-4), y)), sides);
const tube = (points: V3[], radius: number, steps = points.length * 7, sides = 10) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)), false, "centripetal"), steps, radius, sides);
const block = (w: number, h: number, d: number, at: V3) => new THREE.BoxGeometry(w, h, d).translate(...at);
const rod = (r: number, length: number, at: V3, axis: "x" | "y" | "z") => {
  const g = new THREE.CylinderGeometry(r, r, length, 14);
  if (axis === "x") g.rotateZ(Math.PI / 2);
  if (axis === "z") g.rotateX(Math.PI / 2);
  return g.translate(...at);
};
/** A cap on the end of a pipe. */
const cap = (r: number, at: V3) => new THREE.SphereGeometry(r, 12, 8).translate(...at);

/** Taps stand at the origin, their spouts reaching out over +Z. */
const TAPS: Record<TapStyle, () => THREE.BufferGeometry[]> = {
  arc: () => [
    turned([[0, 0], [0.027, 0], [0.027, 0.006], [0.02, 0.012], [0.02, 0.07], [0.014, 0.078]]),
    tube([[0, 0.06, 0], [0, 0.24, 0], [0, 0.305, 0.03], [0, 0.33, 0.09], [0, 0.305, 0.15], [0, 0.25, 0.175], [0, 0.215, 0.178]], 0.0115, 48),
    rod(0.0135, 0.022, [0, 0.214, 0.178], "y"),
    rod(0.011, 0.03, [0.028, 0.045, 0], "x"),
    tube([[0.042, 0.045, 0], [0.056, 0.06, 0], [0.066, 0.1, 0]], 0.0055),
    cap(0.0055, [0.066, 0.1, 0]),
  ],
  square: () => [
    block(0.05, 0.008, 0.05, [0, 0.004, 0]),
    block(0.026, 0.3, 0.026, [0, 0.15, 0]),
    block(0.026, 0.018, 0.2, [0, 0.291, 0.087]),
    block(0.022, 0.014, 0.022, [0, 0.276, 0.17]),
    block(0.03, 0.02, 0.02, [0.026, 0.1, 0]),
    block(0.008, 0.07, 0.014, [0.044, 0.125, 0]),
  ],
  bridge: () => [
    ...[-1, 1].flatMap((s) => [
      turned([[0, 0], [0.026, 0], [0.024, 0.008], [0.014, 0.018], [0.014, 0.075], [0.019, 0.085], [0.016, 0.1], [0.008, 0.112], [0.008, 0.124], [0, 0.128]]).translate(s * 0.095, 0, 0),
      // A cross on each pillar to turn it by.
      rod(0.0055, 0.062, [s * 0.095, 0.12, 0], "x"),
      rod(0.0055, 0.062, [s * 0.095, 0.12, 0], "z"),
      ...[-1, 1].flatMap((e) => [cap(0.0085, [s * 0.095 + e * 0.031, 0.12, 0]), cap(0.0085, [s * 0.095, 0.12, e * 0.031])]),
    ]),
    rod(0.0095, 0.19, [0, 0.062, 0], "x"),
    turned([[0.0095, 0.05], [0.017, 0.056], [0.017, 0.07], [0.0115, 0.08]]),
    tube([[0, 0.07, 0], [0, 0.22, 0], [0, 0.285, 0.03], [0, 0.305, 0.085], [0, 0.28, 0.14], [0, 0.235, 0.162]], 0.0105, 44),
    turned([[0.0105, 0], [0.014, 0.004], [0.014, 0.016], [0.0105, 0.02]]).translate(0, 0.226, 0.162),
  ],
  spring: () => {
    const coil: V3[] = [];
    const path = new THREE.CatmullRomCurve3([[0, 0.24, 0], [0, 0.42, 0], [0, 0.5, 0.04], [0, 0.515, 0.1], [0, 0.47, 0.16], [0, 0.36, 0.18]].map((p) => new THREE.Vector3(...(p as V3))));
    const turns = 30;
    const frames = path.computeFrenetFrames(turns * 7);
    for (let i = 0; i <= turns * 7; i++) {
      const [p, a] = [path.getPointAt(i / (turns * 7)), (i / 7) * Math.PI * 2];
      p.addScaledVector(frames.normals[i], Math.cos(a) * 0.0135).addScaledVector(frames.binormals[i], Math.sin(a) * 0.0135);
      coil.push([p.x, p.y, p.z]);
    }
    return [
      turned([[0, 0], [0.028, 0], [0.028, 0.008], [0.019, 0.014], [0.019, 0.1], [0.013, 0.11], [0.013, 0.25], [0, 0.25]]),
      tube(coil, 0.003, turns * 7, 5),
      new THREE.TubeGeometry(path, 40, 0.0075, 8),
      turned([[0, 0], [0.018, 0], [0.019, 0.02], [0.013, 0.075], [0.013, 0.11], [0, 0.112]]).translate(0, 0.25, 0.18),
      // The arm that holds the spray.
      rod(0.006, 0.18, [0, 0.3, 0.09], "z"),
      rod(0.0085, 0.24, [0, 0.21, 0], "y"),
      rod(0.011, 0.03, [0.03, 0.06, 0], "x"),
      tube([[0.044, 0.06, 0], [0.06, 0.075, 0], [0.07, 0.115, 0]], 0.0055),
    ];
  },
};

/** A half-round cup to pull a drawer by, open underneath. */
function cup(): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(1, 18, 8, 0, Math.PI, 0, Math.PI / 2);
  return g.scale(0.045, 0.024, 0.026);
}

const knob = () => turned([[0, 0], [0.008, 0], [0.006, 0.006], [0.006, 0.013], [0.014, 0.018], [0.016, 0.024], [0.012, 0.03], [0, 0.032]], 18).rotateX(Math.PI / 2);

/** A door's face in upright half-rounds, standing on the origin and facing +Z. */
export function ribs(width: number, height: number): THREE.BufferGeometry {
  const count = Math.max(2, Math.round(width / 0.024));
  const [pitch, around] = [width / count, 5];
  const [position, index]: number[][] = [[], []];
  for (let i = 0; i < count; i++) {
    const from = position.length / 3;
    for (let k = 0; k <= around; k++) {
      const a = (k / around) * Math.PI;
      const [x, z] = [-width / 2 + (i + 0.5) * pitch - (Math.cos(a) * pitch) / 2, Math.sin(a) * pitch * 0.42];
      position.push(x, 0, z, x, height, z);
    }
    for (let k = 0; k < around; k++) {
      const n = from + k * 2;
      index.push(n, n + 2, n + 1, n + 1, n + 2, n + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array((position.length / 3) * 2), 2));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

const PLATE: Array<[number, number]> = [[0, 0], [0.07, 0], [0.12, 0.012], [0.125, 0.014], [0.118, 0.016], [0.07, 0.005], [0, 0.005]];
const BOWL: Array<[number, number]> = [[0, 0], [0.032, 0], [0.036, 0.006], [0.066, 0.036], [0.074, 0.062], [0.07, 0.062], [0.06, 0.036], [0.03, 0.012], [0, 0.01]];
const MUG: Array<[number, number]> = [[0, 0], [0.036, 0], [0.04, 0.006], [0.04, 0.088], [0.036, 0.088], [0.035, 0.01], [0, 0.008]];
const JUG: Array<[number, number]> = [[0, 0], [0.05, 0], [0.066, 0.05], [0.06, 0.11], [0.042, 0.16], [0.05, 0.19], [0.046, 0.19], [0.038, 0.16], [0, 0.15]];
const JAR: Array<[number, number]> = [[0, 0], [0.05, 0], [0.052, 0.006], [0.052, 0.13], [0.046, 0.14], [0.046, 0.158], [0.05, 0.16], [0.05, 0.175], [0, 0.177]];
const stack = (shape: Array<[number, number]>, count: number, rise: number) => Array.from({ length: count }, (_, i) => turned(shape).translate(0, i * rise, 0));

/** What stands together on a shelf, by turns: plates, bowls, mugs, a jug, jars. Its colour goes by the same turns. */
const CROCKERY: Array<{ colour: string; make: () => THREE.BufferGeometry[] }> = [
  { colour: "#f0ece3", make: () => stack(PLATE, 7, 0.009) },
  { colour: "#c9bda8", make: () => stack(BOWL, 4, 0.022) },
  { colour: "#8d9c97", make: () => [turned(MUG).translate(-0.055, 0, 0), turned(MUG).translate(0.055, 0, 0.01)] },
  { colour: "#e6ddcd", make: () => [turned(JUG)] },
  { colour: "#b98d6a", make: () => [turned(JAR).translate(-0.06, 0, 0), turned(JAR).scale(0.9, 0.78, 0.9).translate(0.055, 0, 0)] },
];
export const crockeryColour = (n: number) => CROCKERY[n % CROCKERY.length].colour;

function shapesOf(f: Fixture): THREE.BufferGeometry[] {
  switch (f.kind) {
    case "tap":
      return TAPS[f.style]();
    case "knob":
      return [knob()];
    case "cup":
      return [cup()];
    case "ribs":
      return [ribs(f.width, f.height)];
    case "crockery":
      return CROCKERY[f.n % CROCKERY.length].make();
  }
}

/** A fixture's shape where it goes in the house. */
export function fixtureShape(f: Fixture): THREE.BufferGeometry {
  const parts = shapesOf(f);
  const flat = parts.map((g) => (g.index ? g.toNonIndexed() : g));
  const whole = flat.length > 1 ? mergeGeometries(flat) : flat[0];
  // Plan +y is the scene's −Z.
  whole.rotateY(Math.atan2(f.facing.x, -f.facing.y)).translate(f.at.x, f.z, -f.at.y);
  for (const g of new Set([...parts, ...flat])) if (g !== whole) g.dispose();
  return whole;
}
