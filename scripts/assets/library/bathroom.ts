import * as THREE from "three";
import type { Cover, Kit } from "./kit";
import * as C from "./covers";

/**
 * Baths, showers, toilets, basins, towels and mirrors, and the things that
 * stand on a kitchen worktop. Everything with a hollow in it is a `vessel`:
 * one skin up the outside, over the rim and down the inside.
 */

type Make = (k: Kit) => void;
type V3 = [number, number, number];

const WHITE = C.ceramic("#f7f6f2", 0.14);
const GLASS = C.GLASS;
const METAL = C.CHROME;
const SHADOW = C.dark("#2c2b29", 0.9);

/** One level of a vessel: its width and depth there, how high it is, how square its corners (2 an ellipse, 8 nearly a box) and how far it's shifted. */
interface Ring {
  w: number;
  d: number;
  y: number;
  n?: number;
  x?: number;
  z?: number;
  /** How much its ends rise, as a slipper bath's do: at −X and +X. */
  lift?: [number, number];
}

const AROUND = 56;
function ringPoint(r: Ring, i: number): V3 {
  const a = (i / AROUND) * Math.PI * 2;
  const e = 2 / (r.n ?? 2);
  const [c, s] = [Math.cos(a), Math.sin(a)];
  const [u, v] = [Math.sign(c) * Math.abs(c) ** e, Math.sign(s) * Math.abs(s) ** e];
  const rise = r.lift ? (u < 0 ? r.lift[0] : r.lift[1]) * Math.abs(u) ** 2.6 : 0;
  return [(u * r.w) / 2 + (r.x ?? 0), r.y + rise, (v * r.d) / 2 + (r.z ?? 0)];
}
/** A skin through rings from the first to the last; ends closed off. */
function loft(rings: Ring[], close: [boolean, boolean] = [true, true]): THREE.BufferGeometry {
  const position: number[] = [];
  const index: number[] = [];
  rings.forEach((r) => {
    for (let i = 0; i < AROUND; i++) position.push(...ringPoint(r, i));
  });
  for (let k = 0; k + 1 < rings.length; k++)
    for (let i = 0; i < AROUND; i++) {
      const [a, b] = [k * AROUND + i, k * AROUND + ((i + 1) % AROUND)];
      const [c, d] = [a + AROUND, b + AROUND];
      index.push(a, c, b, b, c, d);
    }
  const lid = (r: Ring, at: number, up: boolean) => {
    const middle = position.length / 3;
    position.push(r.x ?? 0, r.y, r.z ?? 0);
    for (let i = 0; i < AROUND; i++) {
      const [a, b] = [at + i, at + ((i + 1) % AROUND)];
      index.push(...(up ? [middle, b, a] : [middle, a, b]));
    }
  };
  if (close[0]) lid(rings[0], 0, false);
  if (close[1]) lid(rings[rings.length - 1], (rings.length - 1) * AROUND, true);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array((position.length / 3) * 2), 2));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

/** The inside of a tub or a bowl from its rim down, sloping to a flat bottom; `taper` draws it in to stay inside a tub that narrows. */
const hollow = (w: number, d: number, top: number, floor: number, n: number, more: Partial<Ring> = {}, taper = 1): Ring[] => [
  { ...more, w, d, y: top, n },
  { ...more, w: w - 0.012, d: d - 0.012, y: top - 0.014, n },
  { ...more, w: w * 0.95 * taper ** 0.5, d: d * 0.93 * taper ** 0.5, y: floor + (top - floor) * 0.55, n, lift: undefined },
  { ...more, w: w * 0.9 * taper, d: d * 0.86 * taper, y: floor + 0.06, n, lift: undefined },
  { ...more, w: w * 0.84 * taper, d: d * 0.76 * taper, y: floor + 0.015, n, lift: undefined },
  { ...more, w: w * 0.74 * taper, d: d * 0.6 * taper, y: floor, n, lift: undefined },
];

const plug = (k: Kit, at: V3, r = 0.022) => k.rod([at[0], at[1] + 0.001, at[2]], [at[0], at[1] + 0.006, at[2]], r, METAL, r, 20);

/** A pair of lever taps and a spout on a wall, reaching out over +Z. */
function wallTap(k: Kit, x: number, y: number, z: number, reach = 0.16, metal: Cover = METAL) {
  k.rod([x, y, z], [x, y, z + 0.01], 0.03, metal, 0.03, 24);
  k.tube([[x, y, z + 0.005], [x, y, z + reach * 0.75], [x, y - 0.01, z + reach * 0.95], [x, y - 0.045, z + reach]], 0.011, metal, false, 24, 12);
  for (const s of [-1, 1]) {
    k.rod([x + s * 0.1, y, z], [x + s * 0.1, y, z + 0.008], 0.026, metal, 0.026, 24);
    k.rod([x + s * 0.1, y, z], [x + s * 0.1, y, z + 0.05], 0.014, metal, 0.014, 16);
    k.rod([x + s * 0.1, y, z + 0.042], [x + s * 0.15, y, z + 0.042], 0.005, metal);
  }
}
/** A tap that stands on a basin's rim or a worktop, its spout over +Z. */
function basinTap(k: Kit, x: number, y: number, z: number, tall = 0.15, metal: Cover = METAL) {
  k.turned([[0, 0], [0.024, 0], [0.024, 0.005], [0.016, 0.01], [0.016, 0.045], [0.011, 0.05]], metal, [x, y, z]);
  k.tube([[x, y + 0.04, z], [x, y + tall * 0.8, z], [x, y + tall, z + 0.03], [x, y + tall * 0.97, z + 0.08], [x, y + tall * 0.78, z + 0.11]], 0.0095, metal, false, 26, 12);
  k.rod([x + 0.014, y + 0.03, z], [x + 0.045, y + 0.034, z], 0.0055, metal);
  k.rod([x + 0.043, y + 0.032, z], [x + 0.052, y + 0.075, z], 0.0045, metal);
}

/* ---------- Baths ---------- */

/** A bath built in against a wall, with a panel in front. */
export const builtInBath = (w: number, d: number, h: number, panel: Cover, look: "plain" | "framed" | "boards" | "slab", screen = false): Make => (k) => {
  const rim = 0.036;
  const body = h - rim;
  // The rim and the tub, whose outside nobody sees.
  k.add(loft([{ w: w - 0.004, d: d - 0.004, y: body, n: 26 }, { w, d, y: body + 0.008, n: 26 }, { w, d, y: h - 0.006, n: 26 }, { w: w - 0.01, d: d - 0.01, y: h, n: 24 }, ...hollow(w - 0.17, d - 0.15, h, h - 0.42, 4.2)], [false, true]), WHITE);
  const top = look === "slab" ? body + 0.004 : body;
  if (look === "slab") {
    k.box([w, top, 0.03], panel, [0, top / 2, d / 2 - 0.018], undefined, 0.003);
    k.box([0.03, top, d - 0.02], panel, [-w / 2 + 0.016, top / 2, 0], undefined, 0.003);
    k.box([0.03, top, d - 0.02], panel, [w / 2 - 0.016, top / 2, 0], undefined, 0.003);
  } else {
    k.box([w - 0.01, body, 0.02], panel, [0, body / 2, d / 2 - 0.03], undefined, 0.002);
    for (const s of [-1, 1]) k.box([0.02, body, d - 0.03], panel, [s * (w / 2 - 0.016), body / 2, -0.005], undefined, 0.002);
    if (look === "framed") {
      const [cols, rail] = [3, 0.07];
      const cw = (w - 0.02) / cols;
      for (const y of [rail / 2 + 0.06, body - rail / 2]) k.box([w - 0.01, rail, 0.014], panel, [0, y, d / 2 - 0.016], undefined, 0.003);
      for (let i = 0; i <= cols; i++) k.box([rail, body - 0.06, 0.014], panel, [-w / 2 + 0.01 + Math.min(Math.max(i * cw, rail / 2), cols * cw - rail / 2), body / 2 + 0.03, d / 2 - 0.016], undefined, 0.003);
      k.box([w - 0.006, 0.07, 0.024], panel, [0, 0.035, d / 2 - 0.014], undefined, 0.003);
    }
    if (look === "boards") {
      const n = Math.round(w / 0.09);
      for (let i = 0; i < n; i++) k.box([w / n - 0.005, body - 0.01, 0.012], panel, [-w / 2 + ((i + 0.5) * w) / n, body / 2, d / 2 - 0.015], undefined, 0.003);
    }
  }
  plug(k, [w * 0.26, h - 0.42, 0]);
  k.rod([w / 2 - 0.118, h - 0.12, 0], [w / 2 - 0.1, h - 0.12, 0], 0.028, METAL, 0.028, 22);
  const x = w / 2 - 0.3;
  if (!screen) {
    // Taps on the rim at the back.
    for (const s of [-1, 1]) {
      k.turned([[0, 0], [0.02, 0], [0.018, 0.006], [0.012, 0.012], [0.012, 0.045], [0.017, 0.05], [0.017, 0.062], [0, 0.066]], METAL, [x + s * 0.09, h, -d / 2 + 0.04]);
      k.rod([x + s * 0.09 - 0.028, h + 0.056, -d / 2 + 0.04], [x + s * 0.09 + 0.028, h + 0.056, -d / 2 + 0.04], 0.005, METAL);
    }
    k.tube([[x, h, -d / 2 + 0.04], [x, h + 0.1, -d / 2 + 0.04], [x, h + 0.14, -d / 2 + 0.07], [x, h + 0.135, -d / 2 + 0.13], [x, h + 0.1, -d / 2 + 0.155]], 0.011, METAL, false, 26, 12);
  } else {
    wallTap(k, x, h + 0.14, -d / 2, 0.15);
    riser(k, x, 1.05, 2.02, -d / 2, 0.3);
    // A screen at the tap end, hinged on the wall.
    const sw = 0.82;
    k.box([sw, 1.42, 0.007], GLASS, [w / 2 - sw / 2 - 0.02, h + 0.73, d / 2 - 0.035], undefined, 0);
    k.box([0.016, 1.43, 0.022], METAL, [w / 2 - 0.012, h + 0.73, d / 2 - 0.035], undefined, 0.002);
    k.box([sw, 0.012, 0.014], METAL, [w / 2 - sw / 2 - 0.02, h + 0.014, d / 2 - 0.035], undefined, 0.002);
  }
};

/** A shower's pipe up the wall with a wide head over you, a hand shower and the valve. */
function riser(k: Kit, x: number, valve: number, top: number, z: number, out: number, metal: Cover = METAL) {
  const off = 0.05;
  k.rod([x - 0.13, valve, z + off], [x + 0.13, valve, z + off], 0.019, metal, 0.019, 18);
  for (const s of [-1, 1]) {
    k.rod([x + s * 0.075, valve, z], [x + s * 0.075, valve, z + off], 0.014, metal);
    k.rod([x + s * 0.13, valve, z + off], [x + s * 0.165, valve, z + off], 0.023, metal, 0.021, 18);
  }
  k.tube([[x, valve, z + off], [x, top - 0.1, z + off], [x, top - 0.02, z + off + 0.02], [x, top, z + off + 0.09], [x, top, z + out]], 0.0095, metal, false, 40, 10);
  k.rod([x, top, z + out], [x, top - 0.035, z + out], 0.009, metal);
  k.turned([[0, 0], [0.11, 0], [0.112, 0.004], [0.108, 0.009], [0.02, 0.014], [0.014, 0.03], [0, 0.03]], metal, [x, top - 0.055, z + out], undefined, 36);
  k.rod([x, top - 0.25, z], [x, top - 0.25, z + off], 0.008, metal);
  // The hand shower, on a slider, with its hose.
  const hy = valve + 0.42;
  k.box([0.03, 0.045, 0.04], metal, [x, hy, z + off + 0.015], undefined, 0.006);
  k.rod([x, hy - 0.08, z + off + 0.03], [x, hy + 0.1, z + off + 0.07], 0.0105, metal, 0.013);
  k.turned([[0, 0], [0.042, 0], [0.045, 0.008], [0.03, 0.02], [0, 0.024]], metal, [x, hy + 0.115, z + off + 0.1], [70, 0, 0], 26);
  k.tube([[x, hy - 0.08, z + off + 0.03], [x + 0.02, hy - 0.3, z + off + 0.05], [x + 0.06, valve - 0.16, z + off + 0.05], [x + 0.09, valve - 0.2, z + off + 0.03], [x + 0.06, valve - 0.02, z + off]], 0.006, metal, false, 40, 8);
}

/** A tap on a pipe of its own up from the floor, for a bath out in the room. */
function floorTap(k: Kit, x: number, z: number, h: number, metal: Cover = METAL) {
  k.rod([x, 0, z], [x, 0.008, z], 0.045, metal, 0.045, 26);
  k.tube([[x, 0, z], [x, h * 0.8, z], [x, h, z], [x, h + 0.05, z + 0.05], [x, h + 0.045, z + 0.15], [x, h + 0.0, z + 0.19]], 0.015, metal, false, 44, 12);
  k.rod([x - 0.06, h - 0.1, z], [x + 0.06, h - 0.1, z], 0.014, metal);
  k.rod([x + 0.06, h - 0.1, z], [x + 0.085, h - 0.1, z], 0.02, metal, 0.02, 18);
  k.rod([x - 0.06, h - 0.13, z + 0.02], [x - 0.06, h + 0.07, z + 0.035], 0.011, metal, 0.013);
}

export type TubShape = "oval" | "slipper" | "clawfoot" | "square";
/** A bath that stands out in the room. */
export const freeBath = (w: number, d: number, h: number, shape: TubShape, outside: Cover, inside: Cover = WHITE, feet: Cover = METAL): Make => (k) => {
  const tap = 0.1;
  const [D, z] = [d - tap, tap / 2];
  const n = shape === "square" ? 7 : shape === "oval" ? 2.5 : 2.3;
  const lift: [number, number] | undefined = shape === "slipper" ? [0.14, 0.02] : shape === "clawfoot" ? [0.1, 0.1] : undefined;
  const low = lift ? h - Math.max(...lift) : h;
  const foot = shape === "clawfoot" ? 0.12 : 0;
  const out: Ring[] =
    shape === "square"
      ? [{ w: w * 0.9, d: D * 0.86, y: 0, n, z }, { w: w * 0.91, d: D * 0.87, y: 0.02, n, z }, { w: w - 0.006, d: D - 0.006, y: low - 0.03, n, z }, { w, d: D, y: low - 0.012, n, z }, { w: w - 0.006, d: D - 0.006, y: low, n, z }]
      : shape === "clawfoot"
        ? [{ w: w * 0.56, d: D * 0.42, y: foot, n, z }, { w: w * 0.74, d: D * 0.68, y: foot + 0.04, n, z }, { w: w * 0.86, d: D * 0.84, y: foot + 0.15, n, z }, { w: w * 0.92, d: D * 0.9, y: low - 0.06, n, z, lift }, { w: w * 0.945, d: D * 0.92, y: low - 0.024, n, z, lift }]
        : [{ w: w * 0.72, d: D * 0.66, y: 0, n, z }, { w: w * 0.735, d: D * 0.68, y: 0.015, n, z }, { w: w * 0.8, d: D * 0.78, y: h * 0.25, n, z }, { w: w * 0.9, d: D * 0.9, y: h * 0.6, n, z }, { w: w * 0.985, d: D * 0.985, y: low - 0.03, n, z, lift }, { w, d: D, y: low - 0.01, n, z, lift }];
  k.add(loft(out, [true, false]), outside);
  const wall = shape === "clawfoot" ? 0.055 : 0.03;
  if (shape === "clawfoot") {
    // A rolled rim.
    k.add(loft([{ w: w * 0.945, d: D * 0.92, y: low - 0.026, n, z, lift }, { w: w * 0.985, d: D * 0.98, y: low - 0.03, n, z, lift }, { w, d: D, y: low - 0.014, n, z, lift }, { w: w * 0.985, d: D * 0.98, y: low, n, z, lift }, ...hollow(w * 0.925, D * 0.89, low - 0.006, foot + 0.05, n, { z, lift }, 0.84)], [false, true]), inside);
    for (const a of [-1, 1]) for (const b of [-1, 1]) {
      const [x, zz] = [a * w * 0.29, z + b * D * 0.27];
      k.tube([[x - a * 0.02, foot + 0.075, zz - b * 0.02], [x + a * 0.035, foot + 0.02, zz + b * 0.035], [x + a * 0.02, 0.06, zz + b * 0.02], [x + a * 0.05, 0.022, zz + b * 0.05]], 0.018, feet, false, 20, 10);
      k.add(new THREE.SphereGeometry(0.024, 14, 10).scale(1, 0.85, 1), feet, [x + a * 0.05, 0.02, zz + b * 0.05]);
    }
  } else k.add(loft([{ ...out[out.length - 1] }, { w: w - 0.008, d: D - 0.008, y: low, n, z, lift }, ...hollow(w - 2 * wall, D - 2 * wall, low, 0.1, n, { z, lift }, shape === "square" ? 0.97 : 0.82)], [false, true]), inside);
  plug(k, [0, shape === "clawfoot" ? foot + 0.05 : 0.1, z]);
  floorTap(k, shape === "slipper" ? w * 0.12 : 0, -d / 2 + 0.045, Math.max(h + 0.1, 0.78));
};

/* ---------- Showers ---------- */

export type ShowerLook = { frame: Cover; glass: "clear" | "grid" | "fluted"; tray: Cover; /** Only a panel to stand behind, the rest left open. */ open?: boolean };
/** A shower in a corner or against a wall: a low tray, glass in front and on its left. */
export const shower = (w: number, d: number, h: number, look: ShowerLook): Make => (k) => {
  const { frame, glass, tray, open } = look;
  k.box([w, 0.04, d], tray, [0, 0.02, 0], undefined, 0.006);
  k.box([w - 0.09, 0.003, d - 0.09], tray, [0, 0.0405, 0], undefined, 0);
  k.rod([0, 0.041, -d / 2 + 0.2], [0, 0.0445, -d / 2 + 0.2], 0.055, METAL, 0.055, 28);
  const pane = (x0: number, x1: number, side: boolean) => {
    const [mid, len] = [(x0 + x1) / 2, x1 - x0];
    const at = (s: number, y: number, off = 0): V3 => (side ? [-w / 2 + 0.014 + off, y, s] : [s, y, d / 2 - 0.014 - off]);
    const size = (l: number, tall: number, deep: number): V3 => (side ? [deep, tall, l] : [l, tall, deep]);
    const high = h - 0.05;
    k.box(size(len - 0.004, high - 0.02, 0.007), glass === "fluted" ? { ...GLASS, opacity: 0.5 } : GLASS, at(mid, 0.05 + high / 2), undefined, 0);
    if (glass === "fluted") for (let s = x0 + 0.012; s < x1 - 0.008; s += 0.024) k.add(new THREE.CylinderGeometry(0.011, 0.011, high - 0.03, 6, 1, true), { ...GLASS, opacity: 0.28 }, at(s, 0.05 + high / 2));
    const thin = glass === "grid" ? 0.022 : 0.014;
    for (const s of [x0 + thin / 2, x1 - thin / 2]) k.box(size(thin, high, 0.02), frame, at(s, 0.045 + high / 2), undefined, 0.002);
    for (const y of [0.05, h - thin / 2]) k.box(size(len, thin, 0.02), frame, at(mid, y), undefined, 0.002);
    if (glass === "grid") {
      for (let i = 1; i < 4; i++) k.box(size(len, 0.016, 0.018), frame, at(mid, 0.05 + (high * i) / 4), undefined, 0);
      k.box(size(0.016, high, 0.018), frame, at(mid, 0.05 + high / 2), undefined, 0);
    }
    return at;
  };
  if (open) {
    pane(-w / 2, w / 2 - Math.max(0.5, w * 0.42), false);
    k.rod([-w / 2 + 0.25, h - 0.02, d / 2 - 0.014], [-w / 2 + 0.25, h - 0.02, -d / 2], 0.007, frame);
  } else {
    pane(-d / 2, d / 2, true);
    const at = pane(-w / 2, w / 2, false);
    const x = w / 2 - 0.1;
    k.rod(at(x, 0.9, -0.03), at(x, 1.3, -0.03), 0.009, frame);
    for (const y of [0.94, 1.26]) k.rod(at(x, y), at(x, y, -0.03), 0.006, frame);
  }
  riser(k, w * 0.12, 1.08, Math.min(h + 0.05, 2.08), -d / 2, Math.min(0.42, d * 0.45));
  // A shelf in the corner with two bottles on it.
  k.box([0.24, 0.012, 0.1], frame, [w / 2 - 0.16, 1.12, -d / 2 + 0.055], undefined, 0.002);
  for (const [dx, tall, colour] of [[-0.05, 0.17, "#c9b79c"], [0.03, 0.14, "#5c6a61"]] as const) bottle(k, [w / 2 - 0.16 + dx, 1.126, -d / 2 + 0.055], tall, C.ceramic(colour, 0.35));
};

/** A bottle with a pump. */
function bottle(k: Kit, at: V3, tall: number, cover: Cover, top: Cover = C.BLACK_METAL) {
  const b = tall * 0.72;
  k.turned([[0, 0], [0.029, 0], [0.032, 0.004], [0.032, b - 0.014], [0.026, b - 0.003], [0.012, b], [0, b]], cover, at, undefined, 22);
  k.rod([at[0], at[1] + b, at[2]], [at[0], at[1] + b + 0.014, at[2]], 0.013, top, 0.013, 16);
  k.rod([at[0], at[1] + b, at[2]], [at[0], at[1] + tall, at[2]], 0.004, top);
  k.rod([at[0], at[1] + tall - 0.004, at[2] - 0.006], [at[0], at[1] + tall - 0.006, at[2] + 0.036], 0.005, top);
}

/* ---------- Toilets ---------- */

const SEAT_N = 2.35;
/** The bowl from its foot to its rim, with a seat and lid shut on it. */
function pan(k: Kit, w: number, back: number, front: number, foot: number, height: number, seat: Cover, wallHung: boolean) {
  const [L, z] = [front - back, (front + back) / 2];
  const lower: Ring[] = wallHung
    ? [{ w: w * 0.5, d: L * 0.42, y: foot, z: back + L * 0.24, n: 3 }, { w: w * 0.78, d: L * 0.68, y: foot + 0.05, z: back + L * 0.36, n: 2.8 }, { w: w * 0.94, d: L * 0.9, y: foot + 0.15, z: back + L * 0.46, n: 2.6 }]
    : [{ w: w * 0.66, d: L * 0.78, y: 0, z: back + L * 0.4, n: 3.4 }, { w: w * 0.64, d: L * 0.76, y: 0.02, z: back + L * 0.39, n: 3.4 }, { w: w * 0.62, d: L * 0.72, y: height * 0.35, z: back + L * 0.37, n: 3 }, { w: w * 0.84, d: L * 0.88, y: height * 0.72, z: back + L * 0.45, n: 2.6 }];
  k.add(loft([...lower, { w: w * 0.98, d: L * 0.985, y: height - 0.03, z, n: SEAT_N }, { w, d: L, y: height - 0.012, z, n: SEAT_N }, { w: w * 0.99, d: L * 0.99, y: height, z, n: SEAT_N }]), WHITE);
  for (const [y, t, by] of [[height + 0.004, 0.016, 0], [height + 0.022, 0.02, 0.006]] as const)
    k.add(loft([{ w: w - by, d: L - by, y, z, n: SEAT_N }, { w: w + 0.004 - by, d: L + 0.004 - by, y: y + 0.005, z, n: SEAT_N }, { w: w + 0.002 - by, d: L + 0.002 - by, y: y + t - 0.005, z, n: SEAT_N }, { w: w - 0.016 - by, d: L - 0.016 - by, y: y + t, z, n: SEAT_N }]), seat);
}

export const toilet = (w: number, d: number, h: number, look: "close" | "wall" | "high" | "box", seat: Cover = WHITE, panel: Cover = WHITE): Make => (k) => {
  const back = -d / 2;
  const front = d / 2 - 0.004;
  if (look === "close") {
    pan(k, w * 0.95, back + 0.17, front, 0, 0.41, seat, false);
    k.add(loft([{ w: w * 0.74, d: 0.16, y: 0.36, z: back + 0.1, n: 6 }, { w: w * 0.9, d: 0.17, y: 0.44, z: back + 0.092, n: 7 }, { w: w * 0.98, d: 0.178, y: h - 0.05, z: back + 0.092, n: 8 }]), WHITE);
    k.add(loft([{ w, d: 0.184, y: h - 0.05, z: back + 0.093, n: 8 }, { w, d: 0.186, y: h - 0.018, z: back + 0.094, n: 8 }, { w: w - 0.024, d: 0.16, y: h - 0.004, z: back + 0.094, n: 8 }]), WHITE);
    k.rod([0, h - 0.006, back + 0.094], [0, h, back + 0.094], 0.024, METAL, 0.024, 24);
  }
  if (look === "wall" || look === "box") {
    // The cistern is hidden in a low wall behind, with a plate to press.
    const deep = 0.16;
    if (look === "box") {
      k.box([w, h, deep], panel, [0, h / 2, back + deep / 2], undefined, 0.004);
      k.box([w + 0.006, 0.02, deep + 0.012], panel.part === "wood" ? panel : WHITE, [0, h - 0.01, back + deep / 2 + 0.004], undefined, 0.003);
    } else k.box([w, h, deep], panel, [0, h / 2, back + deep / 2], undefined, 0.004);
    k.box([0.23, 0.15, 0.008], METAL, [0, h - 0.17, back + deep + 0.004], undefined, 0.003);
    for (const s of [-1, 1]) k.box([0.1, 0.12, 0.004], METAL, [s * 0.053, h - 0.17, back + deep + 0.009], undefined, 0.0015);
    pan(k, Math.min(0.37, w * 0.94), back + deep, front, look === "wall" ? 0.1 : 0, 0.41, seat, look === "wall");
  }
  if (look === "high") {
    pan(k, 0.38, back + 0.13, front, 0, 0.42, seat, false);
    k.box([0.46, 0.27, 0.19], WHITE, [0, h - 0.15, back + 0.1], undefined, 0.016);
    k.box([0.48, 0.028, 0.205], WHITE, [0, h - 0.014, back + 0.104], undefined, 0.008);
    k.tube([[0, h - 0.28, back + 0.07], [0, 0.8, back + 0.07], [0, 0.5, back + 0.07], [0, 0.4, back + 0.1], [0, 0.38, back + 0.16]], 0.017, METAL, false, 50, 12);
    for (const s of [-1, 1]) k.tube([[s * 0.17, h - 0.3, back + 0.005], [s * 0.17, h - 0.3, back + 0.12], [s * 0.17, h - 0.42, back + 0.03], [s * 0.17, h - 0.45, back + 0.005]], 0.008, METAL, false, 20);
    k.rod([0.2, h - 0.03, back + 0.1], [0.29, h - 0.06, back + 0.1], 0.006, METAL);
    k.rod([0.29, h - 0.06, back + 0.1], [0.29, h - 0.72, back + 0.1], 0.0022, METAL);
    k.turned([[0, 0], [0.012, 0.006], [0.015, 0.03], [0.008, 0.06], [0, 0.064]], C.DARK_WOOD, [0.29, h - 0.78, back + 0.1]);
  }
};

/* ---------- Basins ---------- */

/** A bowl let down into a top at (x, z), or stood on it. */
export function bowl(k: Kit, x: number, top: number, z: number, w: number, d: number, n: number, standing: number, cover: Cover = WHITE) {
  const y = top + standing;
  const deep = standing ? standing - 0.012 : 0.1;
  const outside: Ring[] = standing
    ? [{ w: w * 0.72, d: d * 0.7, y: top, x, z, n }, { w: w * 0.9, d: d * 0.89, y: top + standing * 0.5, x, z, n }, { w: w - 0.004, d: d - 0.004, y: y - 0.006, x, z, n }]
    : [{ w: w + 0.02, d: d + 0.02, y: top, x, z, n }, { w: w + 0.016, d: d + 0.016, y: top + 0.008, x, z, n }];
  // One let in is shown by its rim, its bowl drawn shallow on the unit's own top.
  const inside = standing ? hollow(w - 0.016, d - 0.016, y, y - deep, n, { x, z }) : [{ w, d, y: top + 0.01, x, z, n }, { w: w * 0.96, d: d * 0.95, y: top + 0.004, x, z, n }, { w: w * 0.6, d: d * 0.6, y: top + 0.0015, x, z, n }];
  k.add(loft([...outside, { w, d, y, x, z, n }, ...inside], [standing > 0, true]), cover);
  plug(k, [x, standing ? y - deep : top + 0.0015, z], 0.018);
}

/** A cabinet with a top, and one or two bowls and taps on it. */
export const washstand = (w: number, d: number, h: number, cabinet: (rim: number) => Make, look: { bowls: 1 | 2; kind: "round" | "square" | "let-in"; bowl?: Cover }): Make => (k) => {
  const standing = look.kind === "let-in" ? 0 : 0.12;
  const rim = h - standing - (standing ? 0 : 0.012);
  cabinet(rim)(k);
  const n = look.kind === "square" ? 6 : 2.1;
  const bw = look.kind === "square" ? 0.42 : look.kind === "round" ? 0.38 : 0.44;
  const bd = look.kind === "round" ? 0.36 : 0.32;
  for (const x of look.bowls === 2 ? [-w / 4, w / 4] : [0]) {
    bowl(k, x, rim, 0.035, Math.min(bw, w / look.bowls - 0.08), Math.min(bd, d - 0.12), n, standing, look.bowl);
    basinTap(k, x, rim, -d / 2 + 0.05, standing ? 0.27 : 0.16);
  }
};

/** A basin on a column. */
export const pedestal = (w: number, d: number, h: number): Make => (k) => {
  k.add(loft([{ w: 0.25, d: 0.22, y: 0, z: -0.06, n: 4 }, { w: 0.22, d: 0.19, y: 0.05, z: -0.06, n: 4 }, { w: 0.15, d: 0.14, y: 0.16, z: -0.06, n: 3 }, { w: 0.15, d: 0.14, y: 0.5, z: -0.06, n: 3 }, { w: 0.24, d: 0.2, y: 0.66, z: -0.05, n: 3 }, { w: w * 0.7, d: d * 0.7, y: h - 0.12, z: -0.02, n: 4 }, { w: w * 0.97, d: d * 0.97, y: h - 0.05, n: 5 }, { w, d, y: h - 0.03, n: 5 }, { w, d, y: h - 0.008, n: 5 }, { w: w - 0.016, d: d - 0.016, y: h, n: 5 }, ...hollow(w - 0.15, d - 0.17, h - 0.004, h - 0.14, 2.6, { z: 0.03 })]), WHITE);
  plug(k, [0, h - 0.14, 0.03], 0.018);
  for (const s of [-1, 1]) {
    k.turned([[0, 0], [0.019, 0], [0.016, 0.006], [0.01, 0.012], [0.01, 0.045], [0.014, 0.05], [0, 0.06]], METAL, [s * 0.15, h, -d / 2 + 0.055]);
    for (const a of [0, 90]) k.placed([s * 0.15, h + 0.052, -d / 2 + 0.055], a, () => k.rod([-0.026, 0, 0], [0.026, 0, 0], 0.0045, METAL));
    k.tube([[s * 0.15, h + 0.03, -d / 2 + 0.055], [s * 0.15, h + 0.036, -d / 2 + 0.1], [s * 0.15, h + 0.016, -d / 2 + 0.125]], 0.008, METAL, false, 14);
  }
};

/** A basin hung on the wall, or a trough of stone, with its waste on show. */
export const wallBasin = (w: number, d: number, h: number, cover: Cover = WHITE, square = 7): Make => (k) => {
  const y = h - 0.14;
  k.add(loft([{ w: w * 0.9, d: d * 0.88, y, n: square, z: -d * 0.05 }, { w, d, y: y + 0.03, n: square }, { w, d, y: h - 0.006, n: square }, { w: w - 0.012, d: d - 0.012, y: h, n: square }, ...hollow(w - 0.07, d - 0.14, h, h - 0.11, square * 0.8, { z: 0.045 })]), cover);
  plug(k, [0, h - 0.11, 0.045], 0.018);
  basinTap(k, 0, h, -d / 2 + 0.05, 0.14);
  // The bottle trap.
  k.rod([0, y, 0.02], [0, y - 0.11, 0.02], 0.016, METAL);
  k.turned([[0, 0], [0.032, 0], [0.034, 0.01], [0.034, 0.1], [0.018, 0.115]], METAL, [0, y - 0.22, 0.02]);
  k.rod([0, y - 0.14, 0.02], [0, y - 0.14, -d / 2], 0.014, METAL);
  k.rod([0, y - 0.14, -d / 2], [0, y - 0.14, -d / 2 + 0.008], 0.032, METAL, 0.032, 22);
};

/* ---------- Towels and cabinets ---------- */

/** A towel folded over a rail: two layers hanging from it. */
function hung(k: Kit, x: number, y: number, z: number, w: number, drop: number, cover: Cover, back = 0.8) {
  const t = 0.011;
  k.cushion([w, drop, t], cover, [x, y - drop / 2 + 0.008, z + 0.016], undefined, 0.001, 0.005);
  k.cushion([w - 0.006, drop * back, t], cover, [x, y - (drop * back) / 2 + 0.008, z - 0.014], undefined, 0.001, 0.005);
  k.add(new THREE.CylinderGeometry(0.0205, 0.0205, w, 14, 1, false, -Math.PI / 2, Math.PI).rotateX(0).rotateZ(Math.PI / 2), cover, [x, y, z + 0.001]);
}

export const towelRail = (w: number, d: number, h: number, look: "ladder" | "bar" | "pegs" | "flat", metal: Cover, towels: [Cover, Cover], timber: Cover = C.OAK): Make => (k) => {
  const z = -d / 2;
  if (look === "ladder" || look === "flat") {
    const [x, off] = [w / 2 - 0.014, z + 0.055];
    const flat = look === "flat";
    for (const s of [-1, 1]) {
      if (flat) k.box([0.03, h, 0.014], metal, [s * x, h / 2, off], undefined, 0.003);
      else k.rod([s * x, 0, off], [s * x, h, off], 0.014, metal, 0.014, 16);
      for (const y of [h * 0.1, h * 0.9]) k.rod([s * x, y, z], [s * x, y, off], 0.009, metal);
    }
    // Bars in groups, with gaps to hang a towel through.
    for (const [from, count] of [[0.05, 4], [0.4, 4], [0.74, 4]] as const) for (let i = 0; i < count; i++) {
      const y = h * from + i * 0.05 * (h / 1.1);
      if (flat) k.box([w - 0.05, 0.022, 0.01], metal, [0, y, off + 0.006], undefined, 0.002);
      else k.rod([-x, y, off + 0.008], [x, y, off + 0.008], 0.0095, metal, 0.0095, 12);
    }
    hung(k, 0, h * 0.74 + 0.15 * (h / 1.1), off + 0.01, w * 0.68, h * 0.38, towels[0]);
    hung(k, w * 0.05, h * 0.4 + 0.05 * (h / 1.1), off + 0.01, w * 0.5, h * 0.27, towels[1]);
    return;
  }
  if (look === "bar") {
    const y = h - 0.03;
    for (const s of [-1, 1]) {
      k.rod([s * (w / 2 - 0.02), y, z], [s * (w / 2 - 0.02), y, z + 0.008], 0.024, metal, 0.024, 22);
      k.rod([s * (w / 2 - 0.02), y, z], [s * (w / 2 - 0.02), y, z + 0.066], 0.008, metal);
    }
    k.rod([-w / 2, y, z + 0.066], [w / 2, y, z + 0.066], 0.0085, metal, 0.0085, 14);
    hung(k, -w * 0.12, y, z + 0.066, w * 0.5, h - 0.06, towels[0]);
    hung(k, w * 0.3, y, z + 0.066, w * 0.24, (h - 0.06) * 0.6, towels[1]);
    return;
  }
  // A board of pegs, a towel hanging from two of them.
  const y = h - 0.05;
  k.box([w, 0.09, 0.02], timber, [0, y, z + 0.01], undefined, 0.004);
  const n = Math.max(3, Math.round(w / 0.16));
  for (let i = 0; i < n; i++) {
    const x = -w / 2 + ((i + 0.5) * w) / n;
    k.turned([[0.008, 0], [0.007, 0.04], [0.014, 0.05], [0.014, 0.062], [0, 0.066]], timber, [x, y - 0.008, z + 0.018], [78, 0, 0], 16);
    if (i % 2 === 0 && i < n - 1) for (const [dx, t] of [[-0.03, 0.02], [0.012, 0.032], [0.04, 0.022]] as const) k.cushion([0.06, h - 0.06 - Math.abs(dx) * 1.2, t], towels[(i / 2) % 2], [x + dx, (h - 0.06) / 2 + 0.002, z + 0.048], [0, dx * 300, dx * 30], 0.004, 0.012);
  }
};

/** A cupboard on the wall with mirrors for doors, or a mirror over an open shelf. */
export const mirrorCabinet = (w: number, d: number, h: number, body: Cover, look: "doors" | "shelf" | "framed"): Make => (k) => {
  const foot = look === "shelf" ? 0.13 : 0;
  const t = 0.016;
  k.box([w, h - foot, d - 0.022], body, [0, foot + (h - foot) / 2, -0.011], undefined, 0.003);
  if (look === "shelf") {
    k.box([w, t, d - 0.01], body, [0, t / 2, -0.005], undefined, 0.003);
    for (const s of [-1, 1]) k.box([t, foot + 0.01, d - 0.01], body, [s * (w / 2 - t / 2), foot / 2, -0.005], undefined, 0.002);
    k.box([w, foot, 0.01], body, [0, foot / 2, -d / 2 + 0.006], undefined, 0);
    bottle(k, [-w * 0.28, t, 0], 0.1, C.ceramic("#b9a58a"));
    k.turned([[0, 0], [0.03, 0], [0.032, 0.05], [0.028, 0.05], [0.027, 0.006], [0, 0.006]], C.ceramic("#e9e4da"), [w * 0.2, t, 0.004]);
  }
  const doors = w > 0.5 && look !== "framed" ? 2 : 1;
  for (let i = 0; i < doors; i++) {
    const [dw, x] = [w / doors - 0.004, -w / 2 + ((i + 0.5) * w) / doors];
    const [mid, tall] = [foot + (h - foot) / 2, h - foot - 0.002];
    if (look === "framed") {
      for (const s of [-1, 1]) {
        k.box([0.022, tall, 0.022], body, [x + s * (dw / 2 - 0.011), mid, d / 2 - 0.011], undefined, 0.002);
        k.box([dw, 0.022, 0.022], body, [x, mid + s * (tall / 2 - 0.011), d / 2 - 0.011], undefined, 0.002);
      }
      k.box([dw - 0.03, tall - 0.03, 0.006], C.MIRROR, [x, mid, d / 2 - 0.009], undefined, 0);
    } else k.box([dw, tall, 0.018], C.MIRROR, [x, mid, d / 2 - 0.0105], undefined, 0.0015);
  }
};

/* ---------- Washing ---------- */

const laundry = (k: Kit, w: number, d: number, h: number, y: number, body: Cover, dryer: boolean) => {
  k.box([w, h - 0.012, d - 0.03], body, [0, y + h / 2 + 0.004, -0.015], undefined, 0.01);
  const f = d / 2 - 0.03;
  k.box([w - 0.01, 0.1, 0.014], body, [0, y + h - 0.065, f + 0.006], undefined, 0.004);
  k.rod([0, y + h - 0.065, f + 0.01], [0, y + h - 0.065, f + 0.034], 0.028, C.STEEL, 0.025, 28);
  k.box([0.12, 0.04, 0.003], C.SCREEN, [w * 0.27, y + h - 0.065, f + 0.0135], undefined, 0);
  if (!dryer) k.box([0.15, 0.064, 0.004], body, [-w * 0.3, y + h - 0.065, f + 0.014], undefined, 0.0015);
  const c = y + (h - 0.1) * 0.52;
  k.add(new THREE.TorusGeometry(0.185, 0.024, 12, 44), dryer ? body : C.STEEL, [0, c, f + 0.008]);
  k.add(new THREE.SphereGeometry(0.17, 32, 10, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2).scale(1, 1, 0.16), C.SCREEN, [0, c, f + 0.006]);
  k.box([0.018, 0.085, 0.014], C.dark("#3a3c3e"), [0.186, c, f + 0.033], undefined, 0.004);
  k.box([w - 0.03, 0.05, 0.006], SHADOW, [0, y + 0.03, f], undefined, 0);
};
export const washer = (w: number, d: number, h: number, body: Cover, dryer = false): Make => (k) => laundry(k, w, d, h, 0, body, dryer);
export const laundryStack = (w: number, d: number, h: number, body: Cover): Make => (k) => {
  laundry(k, w, d, h / 2, 0, body, false);
  laundry(k, w, d, h / 2, h / 2, body, true);
};

/* ---------- For the worktop ---------- */

export const kettle = (w: number, h: number, body: Cover, look: "modern" | "gooseneck" | "whistling", grip: Cover = C.dark("#26272a", 0.5)): Make => (k) => {
  const r = w * 0.34;
  const x = w * 0.02;
  if (look === "modern") {
    k.rod([x, 0, 0], [x, 0.018, 0], r * 1.04, grip, r * 1.04, 30);
    k.turned([[0, 0.02], [r, 0.02], [r * 1.01, 0.03], [r * 0.84, h * 0.78], [r * 0.78, h * 0.84], [0, h * 0.86]], body, [x, 0, 0], undefined, 36);
    k.turned([[0, 0], [r * 0.72, 0], [r * 0.66, 0.012], [0.014, 0.016], [0.014, 0.026], [0, 0.03]], grip, [x, h * 0.86, 0], undefined, 28);
    k.slab([[0, -0.022], [0.06, -0.006], [0.06, 0.006], [0, 0.022]], 0.02, body, [x + r * 0.76, h * 0.74, 0], [0, 0, 24]);
    k.tube([[x - r * 0.78, h * 0.8, 0], [x - r * 1.35, h * 0.8, 0], [x - r * 1.45, h * 0.55, 0], [x - r * 1.2, h * 0.24, 0], [x - r * 0.96, h * 0.2, 0]], 0.0115, grip, false, 30, 10);
  } else if (look === "gooseneck") {
    k.rod([x, 0, 0], [x, 0.022, 0], r * 1.15, grip, r * 1.15, 30);
    k.turned([[0, 0.024], [r * 1.05, 0.024], [r * 1.08, 0.04], [r * 0.78, h * 0.68], [r * 0.7, h * 0.72], [0, h * 0.73]], body, [x, 0, 0], undefined, 36);
    k.turned([[0, 0], [r * 0.62, 0], [r * 0.5, 0.01], [0.006, 0.014], [0.012, 0.034], [0, 0.038]], body, [x, h * 0.73, 0], undefined, 24);
    k.tube([[x + r * 0.9, h * 0.2, 0], [x + r * 1.5, h * 0.26, 0], [x + r * 1.55, h * 0.56, 0], [x + r * 1.75, h * 0.72, 0], [x + r * 2.05, h * 0.69, 0]], 0.0075, body, false, 36, 10);
    k.tube([[x - r * 0.72, h * 0.68, 0], [x - r * 1.5, h * 0.7, 0], [x - r * 1.6, h * 0.45, 0], [x - r * 1.5, h * 0.25, 0]], 0.0105, grip, false, 26, 10);
  } else {
    k.turned([[0, 0], [r * 1.1, 0], [r * 1.22, 0.012], [r * 1.24, h * 0.22], [r * 1.05, h * 0.42], [r * 0.6, h * 0.55], [r * 0.5, h * 0.57], [0, h * 0.58]], body, [x, 0, 0], undefined, 40);
    k.turned([[0, 0], [r * 0.5, 0], [r * 0.4, 0.012], [0.008, 0.016], [0.014, 0.034], [0, 0.04]], body, [x, h * 0.57, 0], undefined, 24);
    k.rod([x + r * 0.95, h * 0.3, 0], [x + r * 1.55, h * 0.56, 0], 0.02, body, 0.0125, 18);
    k.tube([[x - r * 0.9, h * 0.45, 0], [x - r * 0.85, h * 0.85, 0], [x, h * 0.99, 0], [x + r * 0.85, h * 0.85, 0], [x + r * 0.9, h * 0.45, 0]], 0.0065, METAL, false, 34, 10);
    k.tube([[x - r * 0.5, h * 0.945, 0], [x, h * 0.985, 0], [x + r * 0.5, h * 0.945, 0]], 0.0125, grip, false, 14, 10);
  }
};

export const toaster = (w: number, d: number, h: number, body: Cover, round = 0.035): Make => (k) => {
  k.box([w - 0.018, h - 0.02, d], body, [0, h / 2 + 0.008, 0], undefined, round);
  for (const s of [-1, 1]) k.box([0.016, h - 0.02 - round * 1.1, d - round * 1.1], C.STEEL, [s * (w / 2 - 0.009), h / 2 + 0.006, 0], undefined, 0.007);
  for (const z of [-0.033, 0.033]) k.box([w * 0.66, 0.004, 0.03], C.dark("#151515", 0.9), [0, h - 0.001, z], undefined, 0);
  k.box([0.022, 0.016, 0.034], C.dark("#232425"), [w / 2 + 0.004, h * 0.66, 0], undefined, 0.004);
  k.rod([w / 2 - 0.006, h * 0.3, 0], [w / 2 + 0.008, h * 0.3, 0], 0.016, C.dark("#232425"), 0.014, 20);
  for (const a of [-1, 1]) for (const b of [-1, 1]) k.rod([a * w * 0.36, 0, b * d * 0.33], [a * w * 0.36, 0.012, b * d * 0.33], 0.01, C.dark("#232425"));
};

/** Chopping boards leaning on the wall behind, one before another. */
export const boards = (w: number, d: number, h: number, one: Cover, two: Cover): Make => (k) => {
  const z = -d / 2;
  k.add(new THREE.CylinderGeometry(w * 0.33, w * 0.33, 0.02, 44).rotateX(Math.PI / 2), two, [w * 0.14, w * 0.335, z + 0.055], [-8, 0, 0]);
  k.box([w * 0.52, h * 0.78, 0.018], one, [-w * 0.2, h * 0.39 + 0.002, z + 0.072], [-9, 0, 0], 0.008);
  k.box([0.045, h * 0.2, 0.018], one, [-w * 0.2, h * 0.84, z + 0.044], [-9, 0, 0], 0.008);
  k.box([w * 0.36, h * 0.46, 0.014], two, [w * 0.22, h * 0.23 + 0.002, z + 0.098], [-11, 0, 0], 0.006);
};

/** A pot of spoons, spatulas and a whisk. */
export const utensils = (r: number, h: number, pot: Cover, timber: Cover): Make => (k) => {
  const p = h * 0.44;
  k.turned([[0, 0], [r * 0.9, 0], [r, 0.006], [r, p], [r - 0.006, p], [r - 0.008, 0.012], [0, 0.01]], pot, [0, 0, 0], undefined, 32);
  const spread: Array<[number, number, number, "spoon" | "flat" | "whisk"]> = [[-0.7, 0.2, 1, "spoon"], [0.1, -0.6, 0.94, "flat"], [0.7, 0.1, 0.9, "spoon"], [-0.2, 0.65, 0.85, "flat"], [0.35, 0.4, 0.96, "whisk"]];
  for (const [u, v, tall, end] of spread) {
    const [foot, top]: [V3, V3] = [[-u * r * 0.4, 0.015, -v * r * 0.4], [u * r * 1.15, h * tall - 0.05, v * r * 1.15]];
    k.rod(foot, top, 0.0045, end === "whisk" ? C.STEEL : timber, 0.0055, 10);
    const at: V3 = [top[0] + u * 0.008, top[1] + 0.022, top[2] + v * 0.008];
    if (end === "spoon") k.add(new THREE.SphereGeometry(0.026, 16, 10).scale(0.82, 1.25, 0.3), timber, at, [0, u * 50, -u * 14]);
    if (end === "flat") k.box([0.046, 0.07, 0.006], timber, at, [0, v * 40, -u * 14], 0.003);
    if (end === "whisk") for (let i = 0; i < 4; i++) k.add(new THREE.TorusGeometry(0.022, 0.0011, 5, 22).scale(1, 1.6, 1).rotateY((i * Math.PI) / 4), C.STEEL, at);
  }
};

export const knifeBlock = (w: number, d: number, h: number, timber: Cover): Make => (k) => {
  k.box([w * 0.8, h * 0.66, d * 0.62], timber, [0, h * 0.35, -d * 0.04], [-16, 0, 0], 0.006);
  k.box([w * 0.8, 0.03, d * 0.8], timber, [0, 0.015, 0.0], undefined, 0.004);
  for (let i = 0; i < 5; i++) {
    const [x, row] = [((i % 3) - 1) * w * 0.24 + (i > 2 ? w * 0.12 : 0), i > 2 ? 1 : 0];
    const y = h * 0.68 + row * -0.012;
    k.box([0.016, h * 0.3, 0.024], C.dark("#1f2021"), [x, y + h * 0.13, -d * 0.18 + row * 0.055 - 0.01], [-16, 0, 0], 0.005);
  }
};

/** Fruit heaped in a bowl. */
export const fruitBowl = (r: number, h: number, dish: Cover, fruit: readonly string[]): Make => (k) => {
  const b = h * 0.58;
  k.turned([[0, 0], [r * 0.42, 0], [r * 0.46, 0.008], [r * 0.82, b * 0.55], [r, b], [r - 0.008, b], [r * 0.78, b * 0.58], [r * 0.4, 0.02], [0, 0.016]], dish, [0, 0, 0], undefined, 44);
  const f = r * 0.34;
  const put = (x: number, y: number, z: number, i: number) => {
    k.add(new THREE.SphereGeometry(f, 20, 14).scale(1, 0.9, 1), C.body(fruit[i % fruit.length], 0.42), [x, y, z], [i * 37, i * 61, 0]);
    k.rod([x, y + f * 0.8, z], [x + 0.004, y + f * 1.05, z], 0.0016, C.DARK_WOOD);
  };
  for (let i = 0; i < 5; i++) put(Math.cos((i * Math.PI * 2) / 5) * r * 0.5, b * 0.82, Math.sin((i * Math.PI * 2) / 5) * r * 0.5, i);
  put(0.006, h - f * 0.98, 0, 5);
};

export const jars = (w: number, h: number, lid: Cover, fills: readonly string[], clear = true): Make => (k) => {
  const n = fills.length;
  const r = (w / n) * 0.45;
  fills.forEach((colour, i) => {
    const [x, tall] = [-w / 2 + ((i + 0.5) * w) / n, h * (1 - i * 0.16)];
    const body = tall - 0.026;
    if (clear) {
      k.turned([[0, 0.004], [r - 0.005, 0.004], [r - 0.005, body * 0.72], [0, body * 0.74]], C.body(colour, 0.9), [x, 0, 0], undefined, 26);
      k.turned([[0, 0], [r - 0.003, 0], [r, 0.004], [r, body - 0.006], [r - 0.004, body]], C.GLASS, [x, 0, 0], undefined, 30);
    } else k.turned([[0, 0], [r - 0.003, 0], [r, 0.005], [r, body - 0.006], [r - 0.004, body], [0, body]], C.ceramic(colour, 0.35), [x, 0, 0], undefined, 30);
    k.rod([x, body, 0], [x, tall, 0], r * 0.96, lid, r * 0.96, 28);
  });
};

export const coffeeMachine = (w: number, d: number, h: number, body: Cover): Make => (k) => {
  k.box([w, 0.05, d], body, [0, 0.025, 0], undefined, 0.006);
  k.box([w * 0.86, 0.006, d * 0.46], C.dark("#1c1d1e"), [0, 0.052, d * 0.2], undefined, 0);
  k.box([w, h - 0.05, d * 0.46], body, [0, (h + 0.05) / 2, -d * 0.27], undefined, 0.008);
  k.box([w, h * 0.34, d * 0.9], body, [0, h * 0.83, -d * 0.05], undefined, 0.01);
  k.rod([0, h * 0.66, d * 0.16], [0, h * 0.58, d * 0.16], 0.034, C.CHROME, 0.034, 26);
  k.rod([0, h * 0.58, d * 0.16], [0, h * 0.535, d * 0.16], 0.039, C.CHROME, 0.037, 26);
  k.rod([0, h * 0.56, d * 0.2], [0, h * 0.54, d * 0.5], 0.0105, C.dark("#1c1d1e"), 0.014);
  k.tube([[w * 0.38, h * 0.67, d * 0.26], [w * 0.4, h * 0.5, d * 0.3], [w * 0.41, h * 0.3, d * 0.33]], 0.005, C.CHROME, false, 14);
  k.rod([-w * 0.26, h * 0.84, d * 0.39], [-w * 0.26, h * 0.84, d * 0.408], 0.024, C.CHROME, 0.024, 24);
  for (const x of [0.06, 0.24]) k.rod([w * x, h * 0.84, d * 0.39], [w * x, h * 0.84, d * 0.41], 0.014, C.CHROME, 0.014, 18);
  for (let i = 0; i < 3; i++) k.turned([[0, 0], [0.022, 0], [0.032, 0.05], [0.029, 0.05], [0.02, 0.006], [0, 0.006]], C.ceramic("#f1ede4"), [(i - 1) * w * 0.28, h, -d * 0.12], undefined, 20);
};

export const mixer = (w: number, d: number, h: number, body: Cover): Make => (k) => {
  // It stands side on: the head along X.
  k.add(loft([{ w, d: d * 0.94, y: 0, n: 5 }, { w, d: d * 0.94, y: 0.02, n: 5 }, { w: w * 0.96, d: d * 0.86, y: 0.032, n: 5 }]), body);
  k.add(loft([{ w: w * 0.3, d: d * 0.5, y: 0.03, x: -w * 0.32, n: 4 }, { w: w * 0.24, d: d * 0.42, y: h * 0.4, x: -w * 0.34, n: 4 }, { w: w * 0.28, d: d * 0.46, y: h * 0.68, x: -w * 0.32, n: 3 }]), body);
  k.add(new THREE.CapsuleGeometry(h * 0.155, w * 0.58, 10, 26).rotateZ(Math.PI / 2), body, [-w * 0.02, h * 0.82, 0]);
  k.rod([w * 0.42, h * 0.82, 0], [w * 0.455, h * 0.82, 0], h * 0.07, C.CHROME, h * 0.06, 24);
  k.rod([w * 0.18, h * 0.7, 0], [w * 0.18, h * 0.3, 0], 0.012, C.CHROME);
  k.turned([[0, 0], [0.045, 0], [0.05, 0.01], [d * 0.34, h * 0.12], [d * 0.45, h * 0.44], [d * 0.44, h * 0.44], [d * 0.33, h * 0.13], [0, 0.02]], C.CHROME, [w * 0.18, 0.034, 0], undefined, 40);
};

export const microwave = (w: number, d: number, h: number, body: Cover): Make => (k) => {
  k.box([w, h - 0.012, d - 0.02], body, [0, h / 2 + 0.006, -0.01], undefined, 0.008);
  k.box([w * 0.74, h - 0.03, 0.016], C.SCREEN, [-w * 0.115, h / 2 + 0.006, d / 2 - 0.012], undefined, 0.004);
  k.box([w * 0.2, h - 0.03, 0.012], C.dark("#2a2b2d"), [w * 0.375, h / 2 + 0.006, d / 2 - 0.014], undefined, 0.004);
  k.box([0.012, h * 0.72, 0.014], C.STEEL, [w * 0.235, h / 2 + 0.006, d / 2 + 0.004], undefined, 0.004);
  k.rod([w * 0.375, h * 0.3, d / 2 - 0.01], [w * 0.375, h * 0.3, d / 2 + 0.008], 0.022, C.STEEL, 0.02, 24);
};

/** Soap, lotion and a brush by the sink, on a small tray. */
export const soapTray = (w: number, d: number, tray: Cover, one: Cover, two: Cover): Make => (k) => {
  k.add(loft([{ w, d, y: 0, n: 6 }, { w, d, y: 0.011, n: 6 }, { w: w - 0.012, d: d - 0.012, y: 0.011, n: 6 }, { w: w - 0.016, d: d - 0.016, y: 0.006, n: 6 }]), tray);
  bottle(k, [-w * 0.29, 0.006, 0], 0.165, one);
  bottle(k, [w * 0.0, 0.006, -0.004], 0.165, two);
  k.cushion([0.066, 0.022, 0.044], C.ceramic("#e9dcc4", 0.6), [w * 0.31, 0.018, 0.006], [0, 14, 0], 0.003, 0.01);
};

/** Towels folded and piled. */
export const towelPile = (w: number, d: number, covers: readonly Cover[]): Make => (k) => {
  let y = 0;
  covers.forEach((c, i) => {
    const t = 0.046;
    for (const e of [0, 1]) k.cushion([w - i * 0.012, t / 2 + 0.003, d - i * 0.01], c, [(i % 2) * 0.006, y + t * (0.25 + e * 0.5), 0], [0, (i % 3) - 1, 0], 0.002, 0.01);
    y += t;
  });
};
