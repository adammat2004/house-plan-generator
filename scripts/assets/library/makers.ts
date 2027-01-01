import * as THREE from "three";
import * as C from "./covers";
import { smooth, type Cover, type Kit } from "./kit";

/** Families of furniture, each a function of its size and look. See kit.ts for the frame they're made in. */

type V3 = [number, number, number];
type Make = (k: Kit) => void;
/** The four corners of a piece, for its legs. */
const corners = (x: number, z: number): Array<[number, number]> => [[-x, -z], [x, -z], [-x, z], [x, z]];

export type LegStyle = "taper" | "splay" | "block" | "metal" | "turned" | "plinth" | "bun" | "none";

/** Four legs, or a base, holding something up at height `h`. */
export function legs(k: Kit, w: number, d: number, h: number, style: LegStyle, cover: Cover, inset = 0.06) {
  const [x, z] = [w / 2 - inset, d / 2 - inset];
  if (style === "none") return;
  if (style === "plinth") return k.box([w - 2 * inset, h, d - 2 * inset], cover, [0, h / 2, 0]);
  for (const [cx, cz] of corners(x, z)) {
    const [sx, sz] = [Math.sign(cx), Math.sign(cz)];
    if (style === "taper") k.rod([cx, 0, cz], [cx, h, cz], 0.011, cover, 0.021);
    else if (style === "splay") k.rod([cx + sx * h * 0.12, 0, cz + sz * h * 0.12], [cx - sx * 0.02, h, cz - sz * 0.02], 0.011, cover, 0.022);
    else if (style === "metal") k.rod([cx, 0, cz], [cx, h, cz], 0.01, cover);
    else if (style === "bun") k.turned([[0, 0], [0.026, 0.004], [0.036, h * 0.45], [0.028, h * 0.85], [0.03, h]], cover, [cx, 0, cz], undefined, 16);
    else if (style === "turned") k.turned([[0, 0], [0.018, 0], [0.026, h * 0.05], [0.017, h * 0.1], [0.03, h * 0.42], [0.034, h * 0.62], [0.02, h * 0.7], [0.034, h * 0.74], [0.034, h]], cover, [cx, 0, cz], undefined, 14);
    else k.box([0.055, h, 0.055], cover, [cx, h / 2, cz]);
  }
}

/* ---------- Seats ---------- */

export interface SofaLook {
  w: number;
  d?: number;
  h?: number;
  seats?: number;
  arm?: "slim" | "block" | "round" | "wood" | "none";
  fabric: Cover;
  leg?: LegStyle;
  legCover?: Cover;
  /** Height of the seat's top. */
  seat?: number;
  pillows?: Cover[];
  /** Buttons over the back. */
  tufted?: boolean;
  throwOver?: Cover;
  /** Fabric to the floor. */
  skirt?: boolean;
}

export function sofa(look: SofaLook): Make {
  const { w, d = 0.9, h = 0.82, seats = 3, arm = "block", fabric, leg = "taper", legCover = C.OAK, seat = 0.44, pillows = [], tufted, throwOver, skirt } = look;
  return (k) => {
    const foot = skirt ? 0.02 : leg === "plinth" ? 0.06 : leg === "none" ? 0.02 : 0.14;
    if (!skirt) legs(k, w, d, foot + 0.01, leg, legCover, leg === "plinth" ? 0.05 : 0.09);
    const aw = arm === "slim" ? 0.09 : arm === "block" ? 0.19 : arm === "round" ? 0.2 : arm === "wood" ? 0.05 : 0;
    const back = 0.2;
    const armH = arm === "slim" ? 0.6 : arm === "block" ? 0.58 : arm === "round" ? 0.62 : 0.6;
    const inner = w - 2 * aw;
    const cushionH = 0.17;
    const base = seat - cushionH;
    k.cushion([arm === "wood" || arm === "none" ? w - 0.06 : w - 0.02, base - foot, d - 0.03], fabric, [0, (base + foot) / 2, 0], undefined, 0.004, 0.03);
    // The back, leaning a little.
    k.cushion([w - (arm === "wood" ? 0.1 : 0.02), h - foot - 0.03, 0.15], fabric, [0, (h + foot) / 2 - 0.015, -d / 2 + 0.085], [-3, 0, 0], 0.008, 0.055);
    for (const s of [-1, 1]) {
      const x = s * (w / 2 - aw / 2);
      if (arm === "slim" || arm === "block") k.cushion([aw, armH - foot, d - 0.02], fabric, [x, (armH + foot) / 2, 0.005], undefined, 0.006, arm === "slim" ? 0.035 : 0.05);
      if (arm === "round") {
        k.cushion([aw * 0.8, armH - 0.06 - foot, d - 0.04], fabric, [x, (armH - 0.06 + foot) / 2, 0], undefined, 0.004, 0.04);
        // A rolled top.
        const roll = new THREE.CapsuleGeometry(0.1, d - 0.24, 6, 18);
        k.add(roll.rotateX(Math.PI / 2), fabric, [x + s * 0.012, armH - 0.07, 0.005]);
      }
      if (arm === "wood") {
        k.box([0.05, 0.035, d * 0.86], legCover, [x, armH, 0.02], undefined, 0.012);
        k.rod([x, 0, d / 2 - 0.1], [x, armH, d / 2 - 0.12], 0.013, legCover, 0.02);
        k.rod([x, 0, -d / 2 + 0.08], [x, armH + 0.02, -d / 2 + 0.16], 0.013, legCover, 0.02);
        k.box([0.03, 0.05, d * 0.8], legCover, [x, seat - 0.2, 0]);
      }
    }
    const each = inner / seats;
    const depth = d - back - 0.02;
    for (let i = 0; i < seats; i++) {
      const x = -inner / 2 + each * (i + 0.5);
      k.cushion([each - 0.012, cushionH, depth], fabric, [x, base + cushionH / 2, d / 2 - depth / 2 - 0.005], undefined, 0.022);
      if (tufted) {
        for (let a = 0; a < 3; a++) for (let b = 0; b < 2; b++) k.add(new THREE.SphereGeometry(0.012, 8, 6), fabric, [x + (a - 1) * each * 0.28, seat + 0.1 + b * 0.15, -d / 2 + back - 0.028 - b * 0.006]);
      } else k.cushion([each - 0.02, Math.max(0.26, h - seat + 0.02), 0.15], fabric, [x, seat + Math.max(0.26, h - seat + 0.02) / 2 - 0.01, -d / 2 + back + 0.055], [-11, 0, 0], 0.03, 0.065);
    }
    pillows.forEach((cover, i) => {
      const s = i % 2 ? 1 : -1;
      const n = Math.floor(i / 2);
      k.cushion([0.42 - n * 0.05, 0.42 - n * 0.05, 0.1], cover, [s * (inner / 2 - 0.23 - n * 0.3), seat + 0.2 - n * 0.02, -d / 2 + back + 0.2 + n * 0.05], [-20, s * -14, s * 6], 0.045, 0.045);
    });
    if (throwOver) {
      const x = w / 2 - aw - each * 0.4;
      k.cushion([0.5, 0.02, depth * 0.9], throwOver, [x, seat + 0.028, d / 2 - depth * 0.45], [0, 3, 0], 0.012, 0.01);
      k.cushion([0.5, 0.3, 0.02], throwOver, [x, seat - 0.13, d / 2 + 0.006], [0, 0, 0], 0.004, 0.01);
    }
  };
}

/** A round-backed tub chair. */
export function tubChair({ w, d, h, fabric, seat = 0.44, base }: { w: number; d: number; h: number; fabric: Cover; seat?: number; base: Cover }): Make {
  return (k) => {
    k.turned([[0, 0], [w * 0.3, 0], [w * 0.32, 0.05], [0, 0.05]], base, [0, 0, 0], undefined, 32);
    k.turned([[0, 0.05], [w * 0.4, 0.05], [w * 0.44, 0.1], [w * 0.44, seat - 0.08], [w * 0.4, seat - 0.04], [0, seat - 0.04]], fabric, [0, 0, 0.0], undefined, 36, [1, 1, d / w]);
    k.turned([[0, seat - 0.05], [w * 0.36, seat - 0.05], [w * 0.4, seat], [w * 0.38, seat + 0.05], [w * 0.2, seat + 0.075], [0, seat + 0.08]], fabric, [0, 0, 0.03], undefined, 36, [0.92, 1, (d / w) * 0.92]);
    // The back wraps round from arm to arm, highest behind.
    const [R, T] = [w / 2 - 0.075, 0.07];
    const [n, m] = [36, 14];
    const at: number[] = [];
    const index: number[] = [];
    for (let i = 0; i <= n; i++) {
      const a = Math.PI * (-0.12 + (1.24 * i) / n);
      const rise = Math.sin(Math.min(1, Math.max(0, (a / Math.PI + 0.12) / 1.24)) * Math.PI) ** 0.7;
      const top = seat + 0.1 + (h - seat - 0.1) * rise;
      for (let j = 0; j < m; j++) {
        const t = (j / m) * Math.PI * 2;
        const y = 0.16 + ((top - 0.16) * (1 + Math.sign(Math.sin(t)) * Math.abs(Math.sin(t)) ** 0.35)) / 2;
        const r = R + T * Math.sign(Math.cos(t)) * Math.abs(Math.cos(t)) ** 0.6;
        at.push(Math.cos(a) * r, y, -Math.sin(a) * r * (d / w));
      }
    }
    for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) {
      const [a, b, c, e] = [i * m + j, i * m + ((j + 1) % m), (i + 1) * m + j, (i + 1) * m + ((j + 1) % m)];
      index.push(a, b, c, b, e, c);
    }
    for (const i of [0, n]) for (let j = 1; j < m - 1; j++) index.push(...(i ? [i * m, i * m + j, i * m + j + 1] : [0, j + 1, j]));
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(at, 3));
    g.setIndex(index);
    g.computeVertexNormals();
    // Wound so its outside faces out.
    const probe = new THREE.Vector3().fromBufferAttribute(g.attributes.normal, Math.floor(n / 2) * m);
    if (probe.z > 0) g.setIndex(index.flatMap((_, q) => (q % 3 ? [] : [index[q], index[q + 2], index[q + 1]])));
    g.computeVertexNormals();
    k.add(g, fabric);
  };
}

/** An easy chair in rattan, with loose cushions. */
export function rattanChair(cushion: Cover, cane: Cover = C.RATTAN, w = 0.78, d = 0.8, h = 0.85): Make {
  return (k) => {
    const pole = C.rattan("#e8d2a4");
    for (const s of [-1, 1]) {
      const x = s * (w / 2 - 0.03);
      k.tube([[x, 0, d / 2 - 0.1], [x, 0.35, d / 2 - 0.05], [x, 0.58, d / 2 - 0.12], [x, 0.62, 0], [x, 0.66, -d / 2 + 0.16], [x * 0.95, h - 0.03, -d / 2 + 0.04]], 0.018, pole);
      k.tube([[x, 0, -d / 2 + 0.1], [x, 0.3, -d / 2 + 0.16], [x, 0.66, -d / 2 + 0.14]], 0.018, pole);
      k.box([0.012, 0.3, d * 0.66], cane, [x, 0.45, 0.0]);
      k.rod([x, 0.27, d / 2 - 0.06], [x, 0.27, -d / 2 + 0.14], 0.014, pole);
    }
    k.rod([-w / 2 + 0.03, 0.27, d / 2 - 0.06], [w / 2 - 0.03, 0.27, d / 2 - 0.06], 0.016, pole);
    k.box([w - 0.08, 0.02, d - 0.24], cane, [0, 0.28, 0.02]);
    k.box([w - 0.08, h - 0.32, 0.014], cane, [0, (h + 0.3) / 2, -d / 2 + 0.1], [-10, 0, 0]);
    k.rod([-w / 2 + 0.05, h - 0.03, -d / 2 + 0.04], [w / 2 - 0.05, h - 0.03, -d / 2 + 0.04], 0.018, pole);
    k.cushion([w - 0.12, 0.13, d - 0.24], cushion, [0, 0.36, 0.04], undefined, 0.025);
    k.cushion([w - 0.14, 0.42, 0.12], cushion, [0, 0.62, -d / 2 + 0.2], [-13, 0, 0], 0.03);
  };
}

export type ChairBack = "shell" | "slats" | "spindles" | "wishbone" | "padded" | "cane" | "curved";
export interface ChairLook {
  back: ChairBack;
  frame: Cover;
  seat: Cover;
  leg?: LegStyle;
  h?: number;
  w?: number;
  d?: number;
}

/** A dining chair, its front at +Z. */
export function chair({ back, frame, seat, leg = "splay", h = 0.82, w = 0.47, d = 0.5 }: ChairLook): Make {
  return (k) => {
    const y = 0.45;
    const legCover = leg === "metal" ? C.BLACK_METAL : frame;
    if (back === "shell") {
      legs(k, w * 0.9, d * 0.86, y - 0.02, leg, legCover, 0.05);
      // One moulded sheet: a dished seat running up into the back.
      const [n, m] = [16, 12];
      const line = new THREE.CatmullRomCurve3([[0, y + 0.0, d / 2], [0, y - 0.012, d / 2 - 0.12], [0, y - 0.012, -0.06], [0, y + 0.03, -d / 2 + 0.1], [0, y + 0.15, -d / 2 + 0.05], [0, h, -d / 2 + 0.01]].map((p) => new THREE.Vector3(...(p as V3))));
      const at: number[] = [];
      const index: number[] = [];
      for (const side of [1, -1]) for (let i = 0; i <= n; i++) {
        const p = line.getPoint(i / n);
        const t = line.getTangent(i / n);
        const half = (w / 2) * (i / n < 0.55 ? 1 : 1 - ((i / n - 0.55) / 0.45) ** 2.2 * 0.34);
        for (let j = 0; j <= m; j++) {
          const u = (2 * j) / m - 1;
          const lift = u * u * 0.045;
          at.push(u * half, p.y - t.z * lift + side * 0.006 * Math.abs(t.z), p.z + t.y * lift + side * 0.006 * Math.abs(t.y));
        }
      }
      const row = m + 1;
      const skip = (n + 1) * row;
      for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) {
        const q = i * row + j;
        index.push(q, q + row, q + 1, q + 1, q + row, q + row + 1, skip + q, skip + q + 1, skip + q + row, skip + q + 1, skip + q + row + 1, skip + q + row);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(at, 3));
      g.setIndex(index);
      g.computeVertexNormals();
      const up = g.attributes.normal.getY(4 * row + 6);
      if (up < 0) g.setIndex(index.flatMap((_, q) => (q % 3 ? [] : [index[q], index[q + 2], index[q + 1]])));
      g.computeVertexNormals();
      return k.add(g, seat);
    }
    legs(k, w, d * 0.96, y - 0.03, leg, legCover, 0.045);
    const soft = seat.part !== "wood";
    if (soft) k.cushion([w - 0.02, 0.07, d - 0.04], seat, [0, y - 0.005, 0.01], undefined, 0.012, 0.03);
    else k.box([w, 0.03, d - 0.02], seat, [0, y - 0.015, 0.01], undefined, 0.012);
    if (soft) k.box([w - 0.05, 0.04, d - 0.07], frame, [0, y - 0.055, 0.01]);
    const [top, z] = [h, -d / 2 + 0.035];
    const post = (x: number, lean = 0.045) => k.rod([x, y - 0.04, z], [x, top - 0.02, z - lean], 0.015, back === "padded" ? legCover : frame, 0.011);
    if (back === "padded") k.cushion([w - 0.03, top - y - 0.06, 0.06], seat, [0, (top + y) / 2 + 0.04, z - 0.02], [-7, 0, 0], 0.012, 0.03);
    if (back === "padded") for (const s of [-1, 1]) k.rod([s * (w / 2 - 0.07), y - 0.05, z], [s * (w / 2 - 0.07), y + 0.14, z - 0.01], 0.012, legCover);
    if (back === "slats" || back === "spindles" || back === "cane") {
      for (const s of [-1, 1]) post(s * (w / 2 - 0.035));
      k.box([w - 0.03, back === "spindles" ? 0.05 : 0.07, 0.018], frame, [0, top - 0.035, z - 0.043], [-6, 0, 0], 0.008);
      if (back === "slats") for (const y1 of [0.36, 0.68]) k.box([w - 0.08, 0.05, 0.014], frame, [0, y + (top - y) * y1, z - 0.02 - 0.03 * y1], [-6, 0, 0]);
      if (back === "spindles") for (let i = -2; i <= 2; i++) k.rod([i * 0.07, y - 0.02, z], [i * 0.075, top - 0.05, z - 0.04], 0.007, frame);
      if (back === "cane") {
        k.box([w - 0.09, top - y - 0.16, 0.008], C.RATTAN, [0, (top + y) / 2 + 0.0, z - 0.024], [-6, 0, 0]);
        k.box([w - 0.08, 0.025, 0.018], frame, [0, y + 0.08, z - 0.01], [-6, 0, 0]);
      }
    }
    if (back === "wishbone" || back === "curved") {
      const r = w / 2 - 0.01;
      const arc = Array.from({ length: 11 }, (_, i): V3 => {
        const a = Math.PI * (-0.04 + (1.08 * i) / 10);
        return [Math.cos(a) * r, top - 0.08 + Math.sin(a) * 0.05, 0.03 - Math.sin(a) * (d / 2 + 0.005)];
      });
      k.tube(arc, back === "curved" ? 0.022 : 0.015, frame, false, 40);
      for (const s of [-1, 1]) {
        k.rod([s * (w / 2 - 0.045), y - 0.04, z], [s * r * 0.8, top - 0.05, -d * 0.31], 0.014, frame);
        if (back === "wishbone") k.rod([s * 0.018, y - 0.02, z + 0.01], [s * 0.085, top - 0.04, -d / 2 + 0.05], 0.009, frame);
        k.rod([s * (w / 2 - 0.05), y - 0.03, d / 2 - 0.06], [s * r, top - 0.09, 0.05], 0.013, frame);
      }
      if (back === "curved") k.cushion([w - 0.12, 0.15, 0.05], seat, [0, top - 0.1, -d / 2 + 0.06], [-5, 0, 0], 0.012, 0.024);
    }
  };
}

export function barStool({ h = 0.66, seat, frame, back = false, round = false }: { h?: number; seat: Cover; frame: Cover; back?: boolean; round?: boolean }): Make {
  return (k) => {
    const w = 0.4;
    if (round) k.turned([[0, h - 0.07], [w * 0.44, h - 0.07], [w * 0.47, h - 0.035], [w * 0.44, h], [0, h + 0.006]], seat);
    else k.cushion([w, 0.07, w], seat, [0, h - 0.03, 0], undefined, 0.012, 0.03);
    for (const [x, z] of corners(w / 2 - 0.05, w / 2 - 0.05)) k.rod([x * 1.25, 0, z * 1.25], [x * 0.9, h - 0.06, z * 0.9], 0.012, frame, 0.013);
    const ring = 0.17;
    for (const [a, b] of [[[-1, -1], [1, -1]], [[1, -1], [1, 1]], [[1, 1], [-1, 1]], [[-1, 1], [-1, -1]]]) k.rod([a[0] * ring, 0.22, a[1] * ring], [b[0] * ring, 0.22, b[1] * ring], 0.009, frame);
    if (back) {
      for (const s of [-1, 1]) k.rod([s * 0.15, h - 0.05, -0.16], [s * 0.16, h + 0.24, -0.2], 0.011, frame);
      k.cushion([w - 0.02, 0.17, 0.05], seat, [0, h + 0.19, -0.185], [-7, 0, 0], 0.01, 0.024);
    }
  };
}

export function ottoman(w: number, d: number, h: number, cover: Cover, leg: LegStyle = "bun", legCover: Cover = C.OAK, round = false): Make {
  return (k) => {
    const foot = leg === "none" ? 0 : 0.08;
    if (!round) {
      legs(k, w, d, foot + 0.02, leg, legCover);
      k.cushion([w, h - foot - 0.12, d], cover, [0, foot + (h - foot - 0.12) / 2, 0], undefined, 0.004, 0.04);
      return k.cushion([w - 0.01, 0.14, d - 0.01], cover, [0, h - 0.08, 0], undefined, 0.02, 0.05);
    }
    const r = w / 2;
    k.turned([[0, 0.01], [r * 0.86, 0.01], [r * 0.98, h * 0.2], [r, h * 0.5], [r * 0.96, h * 0.82], [r * 0.8, h * 0.96], [0, h]], cover, [0, 0, 0], undefined, 40, [1, 1, d / w]);
  };
}

export function bench(w: number, d: number, h: number, seat: Cover, frame: Cover, leg: LegStyle = "splay"): Make {
  return (k) => {
    legs(k, w, d, h - 0.05, leg, frame, 0.06);
    if (seat.part === "wood") k.box([w, 0.045, d], seat, [0, h - 0.022, 0], undefined, 0.012);
    else {
      k.box([w - 0.02, 0.04, d - 0.02], frame, [0, h - 0.09, 0]);
      k.cushion([w, 0.085, d], seat, [0, h - 0.04, 0], undefined, 0.012, 0.035);
    }
  };
}

/* ---------- Tables ---------- */

export type Base = "legs" | "splay" | "hairpin" | "pedestal" | "trestle" | "sled" | "slab" | "drum" | "turned" | "cross";
export interface TableLook {
  w: number;
  d: number;
  h: number;
  shape?: "rect" | "round" | "oval" | "pebble";
  top: Cover;
  base: Base;
  baseCover?: Cover;
  thick?: number;
  shelf?: Cover;
}

const oval = (w: number, d: number, power = 1): Array<[number, number]> =>
  Array.from({ length: 48 }, (_, i) => {
    const a = (i / 48) * Math.PI * 2;
    return [Math.sign(Math.cos(a)) * Math.abs(Math.cos(a)) ** power * (w / 2), Math.sign(Math.sin(a)) * Math.abs(Math.sin(a)) ** power * (d / 2)];
  });
const pebble = (w: number, d: number): Array<[number, number]> =>
  Array.from({ length: 56 }, (_, i) => {
    const a = (i / 56) * Math.PI * 2;
    const r = 0.93 + 0.07 * Math.sin(2 * a + 0.7) - 0.05 * Math.cos(3 * a);
    return [Math.cos(a) * r * (w / 2), Math.sin(a) * r * (d / 2)];
  });

export function table({ w, d, h, shape = "rect", top, base, baseCover = top, thick = 0.035, shelf }: TableLook): Make {
  return (k) => {
    const under = h - thick;
    if (shape === "rect") k.box([w, thick, d], top, [0, h - thick / 2, 0], undefined, 0.01);
    else k.slab(shape === "pebble" ? pebble(w, d) : oval(w, d, shape === "oval" && w > d * 1.3 ? 0.8 : 1), thick, top, [0, under, 0], undefined, Math.min(0.01, thick / 3));
    const round = shape !== "rect";
    const [fx, fz] = round ? [w * 0.7, d * 0.7] : [w, d];
    if (base === "legs") {
      legs(k, fx, fz, under, "block", baseCover, 0.05);
      if (!round) for (const s of [-1, 1]) {
        k.box([w - 0.16, 0.07, 0.02], baseCover, [0, under - 0.035, s * (d / 2 - 0.05)]);
        k.box([0.02, 0.07, d - 0.16], baseCover, [s * (w / 2 - 0.05), under - 0.035, 0]);
      }
    }
    if (base === "turned") {
      legs(k, fx, fz, under, "turned", baseCover, 0.07);
      if (!round) for (const s of [-1, 1]) {
        k.box([w - 0.16, 0.08, 0.02], baseCover, [0, under - 0.04, s * (d / 2 - 0.07)]);
        k.box([0.02, 0.08, d - 0.16], baseCover, [s * (w / 2 - 0.07), under - 0.04, 0]);
      }
    }
    if (base === "splay") legs(k, fx, fz, under, "splay", baseCover, round ? 0 : 0.1);
    if (base === "hairpin") for (const [x, z] of corners(fx / 2 - 0.08, fz / 2 - 0.08)) {
      const [sx, sz] = [Math.sign(x), Math.sign(z)];
      k.rod([x + sx * 0.03, 0, z + sz * 0.03], [x - sx * 0.05, under, z + sz * 0.02], 0.006, baseCover);
      k.rod([x + sx * 0.03, 0, z + sz * 0.03], [x + sx * 0.02, under, z - sz * 0.05], 0.006, baseCover);
    }
    if (base === "pedestal") k.turned([[0, 0], [Math.min(w, d) * 0.3, 0], [Math.min(w, d) * 0.29, 0.02], [0.05, 0.07], [0.04, h * 0.45], [0.06, under - 0.04], [Math.min(w, d) * 0.2, under]], baseCover, [0, 0, 0], undefined, 32);
    if (base === "drum") k.turned([[0, 0], [Math.min(w, d) * 0.3, 0], [Math.min(w, d) * 0.3, under], [0, under]], baseCover, [0, 0, 0], undefined, 40, [Math.max(1, (w / d) * 0.9), 1, 1]);
    if (base === "slab") for (const s of [-1, 1]) k.box([0.05, under, d * 0.78], baseCover, [s * (fx / 2 - 0.12), under / 2, 0], undefined, 0.01);
    if (base === "sled") for (const s of [-1, 1]) {
      const x = s * (w / 2 - 0.14);
      const z = d / 2 - 0.05;
      for (const e of [-1, 1]) k.box([0.03, under, 0.03], baseCover, [x, under / 2, e * z], undefined, 0.003);
      for (const y of [0.015, under - 0.015]) k.box([0.03, 0.03, 2 * z], baseCover, [x, y, 0], undefined, 0.003);
    }
    if (base === "trestle") {
      for (const s of [-1, 1]) {
        const x = s * (w / 2 - 0.26);
        for (const e of [-1, 1]) k.box([0.07, under * 1.04, 0.07], baseCover, [x, under / 2, e * d * 0.19], [e * -17, 0, 0]);
        k.box([0.08, 0.06, d * 0.8], baseCover, [x, under - 0.03, 0]);
      }
      k.box([w - 0.5, 0.08, 0.04], baseCover, [0, h * 0.36, 0]);
    }
    if (base === "cross") for (const s of [-1, 1]) for (const e of [-1, 1]) k.box([0.045, Math.hypot(under, d * 0.7), 0.045], baseCover, [s * (w / 2 - 0.2), under / 2, 0], [(e * Math.atan2(d * 0.7, under) * 180) / Math.PI, 0, 0], 0.004);
    if (shelf) k.box([w - 0.12, 0.02, d - 0.12], shelf, [0, h * 0.33, 0]);
  };
}

/** A table with chairs round it: along both long sides, or evenly round a circle. */
export function diningSet(w: number, d: number, perSide: number, top: Omit<TableLook, "w" | "d" | "h">, seat: Make, round = 0): Make {
  return (k) => {
    if (round) {
      const size = w - 0.72;
      table({ ...top, w: size, d: size, h: 0.75 })(k);
      for (let i = 0; i < round; i++) {
        const a = (i / round) * 360 + 45;
        const r = size / 2 + 0.09;
        k.placed([Math.sin((a * Math.PI) / 180) * r, 0, Math.cos((a * Math.PI) / 180) * r], a + 180, () => seat(k));
      }
      return;
    }
    const [tw, td] = [w - 0.08, d - 0.86];
    table({ ...top, w: tw, d: td, h: 0.75 })(k);
    for (const s of [-1, 1]) for (let i = 0; i < perSide; i++) k.placed([-tw / 2 + 0.02 + ((tw - 0.04) * (i + 0.5)) / perSide, 0, s * (td / 2 + 0.17)], s > 0 ? 180 : 0, () => seat(k));
  };
}

/* ---------- Storage ---------- */

export type Front = "slab" | "shaker" | "reeded" | "cane" | "slatted" | "glass" | "open";
export type Knob = "none" | "knob" | "bar" | "cup";
export interface CabinetLook {
  w: number;
  d: number;
  h: number;
  body: Cover;
  /** The doors' and drawers' cover; the body's when left out. */
  face?: Cover;
  /** Columns from the left, each a list of fronts from the bottom up: [style, share of the height]. */
  columns: Array<Array<[Front, number]>>;
  /** Relative widths of the columns. */
  widths?: number[];
  leg?: LegStyle;
  legCover?: Cover;
  legH?: number;
  knob?: Knob;
  knobCover?: Cover;
  top?: Cover;
  cornice?: boolean;
  /** What stands on open shelves. */
  dressed?: boolean;
}

const BOOKS = ["#8c4a3a", "#d8cdb8", "#3f5360", "#b98d4a", "#5d6b57", "#e6dfd2", "#2f3438", "#a9726a"];

/** A row of books along a shelf. */
export function books(k: Kit, x0: number, x1: number, y: number, z: number, tall: number, seed = 1, deep = 0.17) {
  let [x, n] = [x0, seed];
  while (x < x1 - 0.02) {
    n = (n * 7 + 3) % 97;
    const t = 0.018 + (n % 5) * 0.006;
    const h = tall * (0.72 + ((n * 3) % 10) * 0.028);
    if (x + t > x1) break;
    k.box([t - 0.001, h, deep], { part: "dark", colour: BOOKS[n % BOOKS.length], roughness: 0.8 }, [x + t / 2, y + h / 2, z], undefined, 0);
    x += t;
  }
}

/** A few things on a shelf: books, a bowl, a vase, by turns. */
function shelfThings(k: Kit, x0: number, x1: number, y: number, z: number, room: number, n: number) {
  const w = x1 - x0;
  const tall = Math.min(0.25, room - 0.03);
  if (tall < 0.09) return;
  if (n % 4 === 0) books(k, x0 + 0.01, x0 + w * 0.72, y, z, tall, n + 2);
  else if (n % 4 === 1) {
    k.turned([[0, 0], [0.04, 0], [0.065, tall * 0.35], [0.035, tall * 0.72], [0.04, tall * 0.85]], C.ceramic(n % 3 ? "#d9d0c1" : "#6f7f78"), [x0 + w * 0.3, y, z], undefined, 18);
    books(k, x0 + w * 0.55, x1 - 0.01, y, z, tall * 0.9, n + 5);
  } else if (n % 4 === 2) {
    for (let i = 0; i < 3; i++) k.box([0.22 - i * 0.02, 0.026, 0.16], { part: "dark", colour: BOOKS[(n + i * 3) % BOOKS.length], roughness: 0.8 }, [x0 + w * 0.4, y + 0.013 + i * 0.027, z], [0, i * 5 - 4, 0], 0);
    k.turned([[0, 0], [0.03, 0], [0.07, 0.04], [0.075, 0.055], [0.06, 0.05]], C.ceramic("#c9b79c"), [x0 + w * 0.4, y + 0.08, z], undefined, 18);
  } else books(k, x0 + w * 0.3, x1 - 0.015, y, z, tall, n + 9);
}

export function cabinet(look: CabinetLook): Make {
  const { w, d, h, body, face = body, columns, widths = columns.map(() => 1), leg = "taper", legCover = body, legH = leg === "plinth" ? 0.07 : 0.15, knob = "none", knobCover = C.BRASS, top = body, cornice, dressed } = look;
  return (k) => {
    legs(k, w, d, legH + 0.005, leg, legCover, leg === "plinth" ? 0.025 : 0.07);
    const t = 0.022;
    const over = cornice ? 0.05 : 0;
    const [y0, y1] = [legH, h - t - over];
    k.box([w + (cornice ? 0 : 0.0), t, d], top, [0, h - t / 2 - over, 0], undefined, 0.005);
    if (cornice) {
      k.box([w, 0.03, d], body, [0, h - 0.015, 0], undefined, 0.008);
      k.box([w - 0.03, 0.022, d - 0.015], body, [0, h - 0.04, 0], undefined, 0.006);
    }
    const inner = cornice ? w - 0.04 : w;
    for (const s of [-1, 1]) k.box([t, y1 - y0, d - 0.012], body, [s * (inner / 2 - t / 2), (y0 + y1) / 2, -0.005]);
    k.box([inner, t, d - 0.012], body, [0, y0 + t / 2, -0.005]);
    k.box([inner - 0.01, y1 - y0, 0.01], body, [0, (y0 + y1) / 2, -d / 2 + 0.008], undefined, 0);
    const total = widths.reduce((a, b) => a + b, 0);
    let [x, n] = [-inner / 2 + t, 0];
    columns.forEach((column, c) => {
      const cw = ((inner - 2 * t) * widths[c]) / total;
      if (c) k.box([t * 0.8, y1 - y0, d - 0.03], body, [x, (y0 + y1) / 2, -0.012]);
      const share = column.reduce((a, [, s]) => a + s, 0);
      let y = y0 + t;
      for (const [front, s] of column) {
        const fh = ((y1 - y0 - t) * s) / share;
        const [mx, my, z] = [x + cw / 2, y + fh / 2, d / 2 - 0.018];
        const [fw, fhh] = [cw - 0.006, fh - 0.006];
        if (front === "open") {
          if (y > y0 + t + 0.01) k.box([cw, 0.02, d - 0.03], body, [mx, y - 0.01, -0.01], undefined, 0.002);
          if (dressed) shelfThings(k, x + 0.02, x + cw - 0.02, y + 0.001, 0.0, fh - 0.02, n + c * 3);
        } else {
          // Something solid behind a door that can be seen through.
          if (front === "glass") {
            k.box([fw - 0.1, fhh - 0.1, 0.005], C.GLASS, [mx, my, z], undefined, 0);
            for (const q of [0.34, 0.67]) k.box([cw, 0.015, d - 0.05], body, [mx, y + fh * q, -0.015], undefined, 0);
            shelfThings(k, x + 0.03, x + cw - 0.03, y + 0.004, -0.02, fh * 0.32, 1 + c);
            shelfThings(k, x + 0.03, x + cw - 0.03, y + fh * 0.34 + 0.01, -0.02, fh * 0.32, 2 + c);
            shelfThings(k, x + 0.03, x + cw - 0.03, y + fh * 0.67 + 0.01, -0.02, fh * 0.32, 3 + c);
          }
          if (front === "slab") k.box([fw, fhh, 0.02], face, [mx, my, z], undefined, 0.003);
          if (front === "shaker" || front === "glass" || front === "cane") {
            const rail = front === "cane" ? 0.032 : 0.05;
            if (front === "shaker") k.box([fw - 0.02, fhh - 0.02, 0.01], face, [mx, my, z - 0.004], undefined, 0);
            if (front === "cane") k.box([fw - 0.03, fhh - 0.03, 0.008], C.RATTAN, [mx, my, z - 0.002], undefined, 0);
            for (const e of [-1, 1]) {
              k.box([rail, fhh, 0.02], face, [mx + e * (fw / 2 - rail / 2), my, z], undefined, 0.002);
              k.box([fw - 2 * rail, rail, 0.02], face, [mx, my + e * (fhh / 2 - rail / 2), z], undefined, 0.002);
            }
          }
          if (front === "reeded" || front === "slatted") {
            k.box([fw, fhh, 0.008], front === "slatted" ? C.dark("#2a211b", 0.8) : face, [mx, my, z - 0.008], undefined, 0);
            const pitch = front === "reeded" ? 0.022 : 0.028;
            const count = Math.max(2, Math.round(fw / pitch));
            for (let i = 0; i < count; i++) {
              const px = mx - fw / 2 + (fw * (i + 0.5)) / count;
              if (front === "reeded") k.add(new THREE.CylinderGeometry(pitch * 0.48, pitch * 0.48, fhh, 6, 1, true), face, [px, my, z - 0.003]);
              else k.box([pitch * 0.62, fhh, 0.016], face, [px, my, z], undefined, 0);
            }
          }
          const wide = fw > fhh * 1.25;
          const kx = wide ? mx : mx + (c % 2 ? -1 : 1) * (fw / 2 - 0.035);
          const ky = wide ? my + (fhh > 0.3 ? fhh * 0.3 : 0) : fh > 1.2 ? 1.02 : y + Math.min(fh * 0.72, fh - 0.08);
          const kz = z + 0.012;
          if (knob === "knob") k.add(new THREE.SphereGeometry(0.013, 10, 8), knobCover, [kx, ky, kz + 0.012]);
          if (knob === "bar") k.rod(wide ? [kx - 0.06, ky, kz + 0.014] : [kx, ky - 0.07, kz + 0.014], wide ? [kx + 0.06, ky, kz + 0.014] : [kx, ky + 0.07, kz + 0.014], 0.005, knobCover);
          if (knob === "cup") k.add(new THREE.SphereGeometry(0.03, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(1.3, 0.75, 0.8), knobCover, [kx, ky, kz]);
        }
        y += fh;
        n++;
      }
      x += cw;
    });
  };
}

/** A flat screen on a foot, standing on something at height `y`. */
export function tv(k: Kit, w: number, y: number, z = -0.06) {
  const h = w * 0.565;
  k.box([w, h, 0.028], C.SCREEN, [0, y + 0.06 + h / 2, z], undefined, 0.006);
  k.box([w * 0.34, 0.012, 0.18], C.BLACK_METAL, [0, y + 0.006, z]);
  k.box([0.07, 0.08, 0.02], C.BLACK_METAL, [0, y + 0.04, z - 0.015]);
}

/** An open bookcase: boards between two sides, or on a metal frame. */
export function shelves({ w, d, h, board, frame, count = 5, metalFrame = false, dressed = true, arched = false }: { w: number; d: number; h: number; board: Cover; frame: Cover; count?: number; metalFrame?: boolean; dressed?: boolean; arched?: boolean }): Make {
  return (k) => {
    const foot = 0.08;
    if (metalFrame) for (const [x, z] of corners(w / 2 - 0.012, d / 2 - 0.012)) k.box([0.022, h, 0.022], frame, [x, h / 2, z], undefined, 0.002);
    else for (const s of [-1, 1]) k.box([0.024, arched ? h - w / 2 : h, d], frame, [s * (w / 2 - 0.012), (arched ? h - w / 2 : h) / 2, 0], undefined, 0.004);
    if (!metalFrame) {
      const shape: Array<[number, number]> = arched ? [[-w / 2, 0], ...Array.from({ length: 17 }, (_, i): [number, number] => [-Math.cos((i / 16) * Math.PI) * (w / 2), h - w / 2 + Math.sin((i / 16) * Math.PI) * (w / 2)]), [w / 2, 0]] : [[-w / 2, 0], [-w / 2, h], [w / 2, h], [w / 2, 0]];
      k.slab(shape.map(([x, y]) => [x, -y] as [number, number]).reverse(), 0.012, frame, [0, 0, -d / 2 + 0.0], [90, 0, 0], 0.001);
      if (arched) {
        const half = Array.from({ length: 21 }, (_, i): V3 => [-Math.cos((i / 20) * Math.PI) * (w / 2 - 0.012), h - w / 2 + Math.sin((i / 20) * Math.PI) * (w / 2 - 0.012), 0]);
        for (let i = 0; i < 20; i++) {
          const [a, b] = [half[i], half[i + 1]];
          k.box([Math.hypot(b[0] - a[0], b[1] - a[1]) + 0.006, 0.024, d], frame, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 0], [0, 0, (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI], 0);
        }
      }
    }
    const topY = arched ? h - w / 2 : h;
    const rise = (topY - foot - 0.012) / count;
    for (let i = 0; i <= count; i++) {
      const y = foot + i * rise;
      k.box([w - (metalFrame ? 0.0 : 0.05), 0.024, d - 0.012], board, [0, y, 0.0], undefined, 0.003);
      if (dressed && (i < count || arched)) {
        shelfThings(k, -w / 2 + 0.05, -0.01, y + 0.013, 0, (i === count ? w / 2 - 0.08 : rise) - 0.04, i * 2 + 1);
        shelfThings(k, 0.02, w / 2 - 0.05, y + 0.013, 0, (i === count ? w / 2 - 0.08 : rise) - 0.04, i * 3 + 2);
      }
    }
  };
}

/* ---------- Beds ---------- */

export type Head = "panel" | "slats" | "soft" | "wings" | "metal" | "cane" | "tufted" | "arch";
export interface BedLook {
  w: number;
  d?: number;
  head: Head;
  frame: Cover;
  headCover?: Cover;
  headH?: number;
  duvet: Cover;
  throwOver?: Cover;
  pillows?: Cover[];
  leg?: LegStyle;
  footboard?: boolean;
}

export function bed({ w, d = 2.05, head, frame, headCover = frame, headH = 1.1, duvet, throwOver, pillows = [], leg = "taper", footboard }: BedLook): Make {
  return (k) => {
    const [y, z0] = [0.32, -d / 2];
    legs(k, w, d, 0.16, leg, head === "metal" ? frame : leg === "plinth" ? C.dark("#2c2723", 0.8) : frame, 0.08);
    if (frame.part === "fabric") k.cushion([w, 0.2, d - 0.06], frame, [0, 0.23, 0.02], undefined, 0.004, 0.03);
    else if (head === "metal") {
      for (const s of [-1, 1]) k.rod([s * (w / 2 - 0.02), 0.27, z0 + 0.03], [s * (w / 2 - 0.02), 0.27, d / 2 - 0.03], 0.016, frame);
    } else k.box([w, 0.14, d - 0.05], frame, [0, 0.23, 0.02], undefined, 0.01);
    // Mattress, sheet, and a duvet that hangs over the sides.
    const m = w - (head === "metal" ? 0.08 : 0.06);
    k.cushion([m, 0.2, d - 0.14], C.cotton("#f4f1ea"), [0, y + 0.08, 0.02], undefined, 0.006, 0.05);
    const long = d * 0.66;
    k.cushion([w + 0.03, 0.17, long], duvet, [0, y + 0.135, d / 2 - long / 2 - 0.01], undefined, 0.025, 0.06);
    k.cushion([w + 0.035, 0.075, 0.26], C.cotton("#fbf9f4"), [0, y + 0.205, d / 2 - long - 0.03], undefined, 0.012, 0.035);
    if (throwOver) k.cushion([w + 0.055, 0.18, 0.5], throwOver, [0, y + 0.14, d / 2 - 0.42], undefined, 0.028, 0.06);
    const per = w > 1.2 ? 2 : 1;
    const pw = Math.min(0.68, (m - 0.06) / per - 0.03);
    const row = (cover: Cover, depth: number, size: number, tilt: number, up: number) => {
      for (let i = 0; i < per; i++) k.cushion([pw * size, 0.4 * size, 0.13], cover, [per === 1 ? 0 : (i ? 1 : -1) * (pw / 2 + 0.02), y + up, z0 + depth], [tilt, 0, 0], 0.05, 0.06);
    };
    row(C.cotton("#fbf9f4"), 0.22, 1, -52, 0.27);
    if (pillows[0]) row(pillows[0], 0.38, 0.86, -48, 0.3);
    if (pillows[1]) k.cushion([w * 0.38, 0.24, 0.12], pillows[1], [0, y + 0.28, z0 + 0.56], [-42, 0, 0], 0.045, 0.055);
    // The headboard.
    const hz = z0 + 0.03;
    if (head === "panel") k.box([w + 0.02, headH - 0.2, 0.04], headCover, [0, (headH + 0.2) / 2, hz], undefined, 0.01);
    if (head === "arch") {
      const r = (w + 0.02) / 2;
      const rise = 0.34;
      const shape: Array<[number, number]> = [[-r, 0.2], [-r, headH - rise], ...Array.from({ length: 19 }, (_, i): [number, number] => [-Math.cos(((i + 1) / 20) * Math.PI) * r, headH - rise + Math.sin(((i + 1) / 20) * Math.PI) * rise]), [r, headH - rise], [r, 0.2]];
      k.slab(shape.map(([x, q]) => [x, -q] as [number, number]).reverse(), 0.07, headCover, [0, 0, hz - 0.035], [90, 0, 0], 0.014);
    }
    if (head === "soft" || head === "wings" || head === "tufted") {
      const n = head === "soft" ? 2 : 1;
      for (let i = 0; i < n; i++) k.cushion([(w + 0.04) / n - 0.006, headH - 0.22, 0.11], headCover, [((i + 0.5) / n - 0.5) * (w + 0.04), (headH + 0.22) / 2, hz + 0.02], undefined, 0.014, 0.045);
      if (head === "wings") for (const s of [-1, 1]) k.cushion([0.09, headH - 0.1, 0.3], headCover, [s * (w / 2 + 0.02), (headH + 0.1) / 2, hz + 0.12], undefined, 0.006, 0.04);
      if (head === "tufted") {
        const across = Math.round(w / 0.2);
        for (let j = 0; j < 3; j++) for (let i = 0; i < across - (j % 2); i++) k.add(new THREE.SphereGeometry(0.013, 8, 6), headCover, [-w / 2 + (w * (i + 0.5 + (j % 2) * 0.5)) / across, headH - 0.13 - j * 0.16, hz + 0.084]);
      }
    }
    if (head === "slats") {
      for (const s of [-1, 1]) k.box([0.05, headH, 0.05], headCover, [s * (w / 2 - 0.015), headH / 2, hz]);
      for (const q of [headH - 0.05, headH - 0.42]) k.box([w - 0.08, 0.07, 0.03], headCover, [0, q, hz]);
      const n = Math.round(w / 0.13);
      for (let i = 0; i < n; i++) k.box([0.035, 0.34, 0.016], headCover, [-w / 2 + 0.05 + ((w - 0.1) * (i + 0.5)) / n, headH - 0.24, hz], undefined, 0.003);
    }
    if (head === "cane") {
      k.box([w - 0.06, headH - 0.42, 0.012], C.RATTAN, [0, (headH + 0.34) / 2, hz], undefined, 0);
      for (const s of [-1, 0, 1]) k.box([0.045, headH - 0.1, 0.035], headCover, [s * (w / 2 - 0.012), (headH - 0.1) / 2 + 0.1, hz]);
      for (const q of [headH - 0.022, 0.36]) k.box([w + 0.02, 0.045, 0.035], headCover, [0, q, hz]);
    }
    if (head === "metal") {
      const end = (z: number, top: number) => {
        const x = w / 2 - 0.02;
        k.tube([[-x, 0, z], [-x, top - 0.16, z], [-x + 0.05, top - 0.03, z], [-x + 0.18, top, z], [x - 0.18, top, z], [x - 0.05, top - 0.03, z], [x, top - 0.16, z], [x, 0, z]], 0.017, frame, false, 60);
        const n = Math.round(w / 0.16);
        for (let i = 1; i < n; i++) k.rod([-x + (2 * x * i) / n, 0.27, z], [-x + (2 * x * i) / n, top - 0.01, z], 0.007, frame);
        k.rod([-x, 0.27, z], [x, 0.27, z], 0.01, frame);
      };
      end(z0 + 0.03, headH);
      end(d / 2 - 0.02, headH * 0.62);
    }
    if (footboard) k.box([w + 0.02, 0.44, 0.035], headCover, [0, 0.33, d / 2 - 0.0], undefined, 0.01);
  };
}

/* ---------- Lights ---------- */

export type Shade = "drum" | "cone" | "dome" | "globe" | "empire" | "basket";
export function shade(k: Kit, kind: Shade, r: number, h: number, cover: Cover, at: V3) {
  if (kind === "globe") return k.add(new THREE.SphereGeometry(r, 24, 16), cover, [at[0], at[1] + r, at[2]]);
  const profile: Array<[number, number]> =
    kind === "drum" ? [[r, 0], [r, h], [r - 0.004, h], [r - 0.004, 0], [r, 0]]
    : kind === "cone" ? [[r, 0], [r * 0.35, h], [r * 0.33, h], [r - 0.006, 0], [r, 0]]
    : kind === "empire" ? [[r, 0], [r * 0.78, h * 0.55], [r * 0.6, h], [r * 0.58, h], [r - 0.006, 0], [r, 0]]
    : [[r, 0], [r * 0.985, h * 0.22], [r * 0.86, h * 0.55], [r * 0.6, h * 0.82], [r * 0.22, h * 0.98], [0.001, h], [0.001, h - 0.008], [r * 0.58, h * 0.79], [r * 0.84, h * 0.53], [r * 0.96, h * 0.2], [r - 0.008, 0], [r, 0]];
  k.turned(profile, cover, at, undefined, 32);
}

const bulb = (k: Kit, at: V3, r = 0.035) => k.add(new THREE.SphereGeometry(r, 14, 10), C.GLOW, at);

export function floorLamp(kind: "column" | "tripod" | "arc" | "lantern" | "reader", frame: Cover, cover: Cover, h = 1.6): Make {
  return (k) => {
    if (kind === "column") {
      k.turned([[0, 0], [0.14, 0], [0.14, 0.015], [0.02, 0.03], [0, 0.03]], frame);
      k.rod([0, 0.02, 0], [0, h - 0.24, 0], 0.011, frame);
      shade(k, "drum", 0.2, 0.28, cover, [0, h - 0.28, 0]);
    }
    if (kind === "tripod") {
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2 + Math.PI / 6;
        k.rod([Math.cos(a) * 0.24, 0, Math.sin(a) * 0.24], [Math.cos(a) * 0.03, h - 0.3, Math.sin(a) * 0.03], 0.013, frame, 0.016);
      }
      k.turned([[0, h - 0.34], [0.05, h - 0.34], [0.05, h - 0.28], [0, h - 0.28]], C.BRASS);
      shade(k, "empire", 0.23, 0.28, cover, [0, h - 0.29, 0]);
    }
    if (kind === "arc") {
      k.turned([[0, 0], [0.15, 0], [0.15, 0.05], [0, 0.05]], C.MARBLE, [-0.32, 0, 0]);
      k.tube([[-0.32, 0.04, 0], [-0.33, 0.8, 0], [-0.26, 1.3, 0], [0, h - 0.02, 0], [0.24, h - 0.09, 0], [0.32, h - 0.24, 0]], 0.011, frame, false, 60);
      shade(k, "dome", 0.16, 0.15, cover, [0.32, h - 0.38, 0]);
      bulb(k, [0.32, h - 0.34, 0], 0.045);
    }
    if (kind === "lantern") {
      k.turned([[0, 0], [0.13, 0], [0.13, 0.02], [0, 0.02]], frame);
      k.turned([[0.12, 0.06], [0.17, 0.3], [0.175, 0.7], [0.17, 1.1], [0.12, h - 0.02], [0.118, h - 0.02], [0.165, 1.1], [0.17, 0.7], [0.165, 0.3], [0.118, 0.06], [0.12, 0.06]], cover);
      for (let y = 0.12; y < h - 0.05; y += 0.12) k.add(new THREE.TorusGeometry(0.135 + 0.04 * Math.sin((y / h) * Math.PI), 0.003, 5, 28).rotateX(Math.PI / 2), frame, [0, y, 0]);
    }
    if (kind === "reader") {
      k.turned([[0, 0], [0.13, 0], [0.13, 0.02], [0, 0.02]], frame, [0, 0, -0.08]);
      k.rod([0, 0.02, -0.08], [0, h - 0.14, -0.08], 0.01, frame);
      k.rod([0, h - 0.14, -0.08], [0, h - 0.06, 0.14], 0.008, frame);
      shade(k, "cone", 0.09, 0.15, cover, [0, h - 0.18, 0.15]);
      bulb(k, [0, h - 0.15, 0.15], 0.032);
    }
  };
}

export function tableLamp(kind: "ceramic" | "mushroom" | "stick" | "task" | "jar", foot: Cover, cover: Cover, h = 0.5): Make {
  return (k) => {
    if (kind === "ceramic" || kind === "jar") {
      const s = kind === "jar" ? 1.15 : 1;
      k.turned([[0, 0], [0.055 * s, 0], [0.095 * s, h * 0.14], [0.1 * s, h * 0.24], [0.06 * s, h * 0.38], [0.022, h * 0.44], [0.02, h * 0.47], [0, h * 0.47]], foot);
      k.rod([0, h * 0.44, 0], [0, h * 0.62, 0], 0.007, C.BRASS);
      shade(k, "empire", 0.16, h * 0.44, cover, [0, h * 0.56, 0]);
    }
    if (kind === "mushroom") {
      k.turned([[0, 0], [0.075, 0], [0.08, 0.015], [0.035, 0.05], [0.03, h * 0.6], [0, h * 0.62]], foot);
      shade(k, "dome", 0.14, h * 0.45, cover, [0, h * 0.54, 0]);
    }
    if (kind === "stick") {
      k.turned([[0, 0], [0.07, 0], [0.07, 0.015], [0.012, 0.025], [0.012, h * 0.62], [0, h * 0.62]], foot);
      shade(k, "drum", 0.12, h * 0.4, cover, [0, h * 0.58, 0]);
    }
    if (kind === "task") {
      k.turned([[0, 0], [0.08, 0], [0.08, 0.02], [0, 0.02]], foot, [0, 0, -0.04]);
      k.rod([0, 0.02, -0.04], [0, h * 0.62, -0.1], 0.007, foot);
      k.rod([0, h * 0.62, -0.1], [0, h * 0.95, 0.08], 0.007, foot);
      shade(k, "cone", 0.075, 0.12, cover, [0, h * 0.95 - 0.09, 0.1]);
      bulb(k, [0, h * 0.95 - 0.07, 0.1], 0.028);
    }
  };
}

/** Lights that hang from the ceiling: made with the ceiling at the top, at height `h`. */
export function pendant(kind: "dome" | "drum" | "globes" | "basket" | "paper" | "linear" | "cone" | "ring" | "sputnik", frame: Cover, cover: Cover, w = 0.45, h = 0.9): Make {
  return (k) => {
    const cord = (x: number, y: number, z = 0) => k.rod([x, y, z], [x, h, z], 0.0035, frame, 0.0035, 6);
    const rose = (r = 0.05) => k.turned([[0, h - 0.025], [r, h - 0.025], [r, h], [0, h]], frame, [0, 0, 0], undefined, 24);
    rose();
    const r = w / 2;
    if (kind === "dome") {
      cord(0, r * 0.75);
      shade(k, "dome", r, r * 0.8, cover, [0, 0, 0]);
      bulb(k, [0, r * 0.3, 0], 0.045);
    }
    if (kind === "cone") {
      cord(0, r * 1.1);
      shade(k, "cone", r, r * 1.15, cover, [0, 0, 0]);
      bulb(k, [0, r * 0.25, 0], 0.04);
    }
    if (kind === "drum") {
      cord(0, 0.12);
      shade(k, "drum", r, 0.24, cover, [0, 0, 0]);
      k.turned([[0, 0.01], [r - 0.01, 0.01], [r - 0.01, 0.014], [0, 0.014]], C.GLOW);
    }
    if (kind === "paper") {
      cord(0, r * 1.6);
      k.add(new THREE.SphereGeometry(r, 28, 18).scale(1, 0.86, 1), cover, [0, r * 0.86, 0]);
      for (let i = 1; i < 9; i++) {
        const a = (i / 9) * Math.PI;
        k.add(new THREE.TorusGeometry(Math.sin(a) * r * 1.004, 0.0022, 4, 40).rotateX(Math.PI / 2), C.dark("#d6cbb7", 0.9), [0, r * 0.86 - Math.cos(a) * r * 0.86, 0]);
      }
    }
    if (kind === "basket") {
      cord(0, r * 1.05);
      shade(k, "dome", r, r * 1.1, cover, [0, 0, 0]);
      for (const [q, y] of [[1, 0.006], [0.96, 0.25], [0.8, 0.62]]) k.add(new THREE.TorusGeometry(r * q, 0.007, 6, 36).rotateX(Math.PI / 2), C.rattan("#e0c690"), [0, r * 1.1 * y, 0]);
      bulb(k, [0, r * 0.45, 0], 0.05);
    }
    if (kind === "globes") {
      const n = 3;
      for (let i = 0; i < n; i++) {
        const [a, y] = [(i / n) * Math.PI * 2, i * 0.13];
        const [x, z] = [Math.cos(a) * r * 0.55, Math.sin(a) * r * 0.55];
        const ball = r * 0.44;
        cord(x, y + ball * 2, z);
        k.add(new THREE.SphereGeometry(ball, 20, 14), cover, [x, y + ball, z]);
        k.turned([[0, 0], [0.022, 0], [0.022, 0.04], [0, 0.04]], frame, [x, y + ball * 2 - 0.006, z], undefined, 14);
      }
      rose(r * 0.7);
    }
    if (kind === "linear") {
      for (const s of [-1, 1]) cord(s * r * 0.7, 0.05);
      k.box([w, 0.05, 0.06], frame, [0, 0.035, 0]);
      k.box([w - 0.03, 0.012, 0.045], C.GLOW, [0, 0.008, 0]);
      k.box([w * 0.8, 0.025, 0.05], frame, [0, h - 0.0125, 0]);
    }
    if (kind === "ring") {
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2;
        k.rod([Math.cos(a) * r * 0.97, 0.03, Math.sin(a) * r * 0.97], [0, h, 0], 0.0025, frame, 0.0025, 5);
      }
      k.add(new THREE.TorusGeometry(r - 0.015, 0.015, 10, 60).rotateX(Math.PI / 2), frame, [0, 0.03, 0]);
      k.add(new THREE.TorusGeometry(r - 0.015, 0.012, 8, 60).rotateX(Math.PI / 2), C.GLOW, [0, 0.015, 0]);
    }
    if (kind === "sputnik") {
      const y = r * 0.8;
      cord(0, y);
      k.add(new THREE.SphereGeometry(0.05, 16, 12), frame, [0, y, 0]);
      for (let i = 0; i < 10; i++) {
        const v = new THREE.Vector3(Math.cos(i * 2.4) * Math.sqrt(1 - ((i - 4.5) / 6) ** 2), (i - 4.5) / 6, Math.sin(i * 2.4) * Math.sqrt(1 - ((i - 4.5) / 6) ** 2)).multiplyScalar(r * 0.86);
        k.rod([0, y, 0], [v.x, y + v.y, v.z], 0.005, frame, 0.005, 6);
        k.add(new THREE.SphereGeometry(0.035, 14, 10), cover, [v.x, y + v.y, v.z]);
      }
    }
  };
}

/** A light on the wall, its back at −Z. */
export function wallLight(kind: "shade" | "updown" | "globe" | "swing", frame: Cover, cover: Cover): Make {
  return (k) => {
    const z = -0.1;
    if (kind === "updown") {
      k.box([0.08, 0.22, 0.07], frame, [0, 0.13, z + 0.05], undefined, 0.01);
      for (const y of [0.016, 0.244]) k.box([0.06, 0.008, 0.05], C.GLOW, [0, y, z + 0.05]);
      return;
    }
    k.turned([[0, 0], [0.045, 0], [0.045, 0.015], [0, 0.02]], frame, [0, 0.12, z + 0.002], [90, 0, 0]);
    if (kind === "shade") {
      k.tube([[0, 0.12, z + 0.01], [0, 0.09, z + 0.07], [0, 0.12, z + 0.1]], 0.007, frame);
      shade(k, "empire", 0.085, 0.14, cover, [0, 0.13, z + 0.1]);
    }
    if (kind === "globe") {
      k.rod([0, 0.12, z], [0, 0.12, z + 0.05], 0.01, frame);
      k.add(new THREE.SphereGeometry(0.07, 20, 14), cover, [0, 0.12, z + 0.115]);
    }
    if (kind === "swing") {
      k.tube([[0, 0.12, z + 0.01], [0, 0.2, z + 0.06], [0, 0.24, z + 0.14]], 0.007, frame);
      shade(k, "dome", 0.075, 0.09, cover, [0, 0.15, z + 0.15]);
      bulb(k, [0, 0.17, z + 0.15], 0.026);
    }
  };
}

/* ---------- Dressing a room ---------- */

/** A rug with its design fitted to it. */
export function rug(w: number, d: number, cover: Cover, { round = false, fringe, shag = false }: { round?: boolean; fringe?: Cover; shag?: boolean } = {}): Make {
  return (k) => {
    const t = shag ? 0.03 : 0.014;
    if (cover.texture?.startsWith("art:")) {
      const g = round ? new THREE.CylinderGeometry(w / 2, w / 2, t, 56) : new THREE.BoxGeometry(w, t, d);
      const [p, uv] = [g.attributes.position, g.attributes.uv];
      for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / w + 0.5, p.getZ(i) / d + 0.5);
      k.add(g, cover, [0, t / 2, 0], undefined, true);
    } else if (round) k.turned([[0, 0], [w / 2 - 0.01, 0], [w / 2, t / 2], [w / 2 - 0.01, t], [0, t]], cover, [0, 0, 0], undefined, 56, [1, 1, d / w]);
    else k.box([w, t, d], cover, [0, t / 2, 0], undefined, t / 2.2);
    if (fringe) for (const s of [-1, 1]) for (let z = -d / 2 + 0.02; z < d / 2; z += 0.035) k.box([0.06, 0.004, 0.009], fringe, [s * (w / 2 + 0.025), 0.004, z], undefined, 0);
  };
}

/** A framed picture, its back at −Z and its foot at Y = 0. */
export function picture(w: number, h: number, name: string, frame: Cover, mount = 0.06, at: V3 = [0, 0, 0]): Make {
  return (k) => {
    const [t, deep] = [0.018, 0.028];
    const [x, y, z] = [at[0], at[1] + h / 2, at[2]];
    for (const s of [-1, 1]) {
      k.box([t, h, deep], frame, [x + s * (w / 2 - t / 2), y, z], undefined, 0.002);
      k.box([w - 2 * t, t, deep], frame, [x, y + s * (h / 2 - t / 2), z], undefined, 0.002);
    }
    if (mount) k.box([w - 2 * t, h - 2 * t, 0.012], { part: "linen", colour: "#f6f3ec", roughness: 0.95 }, [x, y, z - 0.004], undefined, 0);
    const [pw, ph] = [w - 2 * t - 2 * mount, h - 2 * t - 2 * mount];
    k.add(new THREE.PlaneGeometry(pw, ph), { ...C.print(name) }, [x, y, z + 0.004], undefined, true);
  };
}

export function mirror(w: number, h: number, kind: "round" | "arch" | "plain" | "sun" | "pebble", frame: Cover): Make {
  return (k) => {
    const flat = (shape: Array<[number, number]>, t: number, cover: Cover, z: number) => k.slab(shape.map(([x, y]) => [x, -y] as [number, number]).reverse(), t, cover, [0, 0, z], [90, 0, 0], 0.001);
    const outline = (inset: number): Array<[number, number]> => {
      const [r, H] = [w / 2 - inset, h - inset];
      if (kind === "plain") return [[-r, inset], [-r, H], [r, H], [r, inset]];
      if (kind === "arch") return [[-r, inset], [-r, h - w / 2], ...Array.from({ length: 23 }, (_, i): [number, number] => [-Math.cos(((i + 1) / 24) * Math.PI) * r, h - w / 2 + Math.sin(((i + 1) / 24) * Math.PI) * r]), [r, h - w / 2], [r, inset]];
      if (kind === "pebble") return pebble(w - 2 * inset, h - 2 * inset).map(([x, y]) => [x, y + h / 2] as [number, number]).reverse();
      const q = kind === "sun" ? 0.5 : 1;
      return Array.from({ length: 48 }, (_, i): [number, number] => [-Math.cos((i / 48) * Math.PI * 2) * r * q, h / 2 + Math.sin((i / 48) * Math.PI * 2) * (h / 2 - inset) * q]);
    };
    if (kind === "sun") for (let i = 0; i < 32; i++) {
      const a = (i / 32) * Math.PI * 2;
      const r = (i % 2 ? 0.86 : 1) * (w / 2);
      k.rod([Math.cos(a) * w * 0.2, h / 2 + Math.sin(a) * w * 0.2, -0.008], [Math.cos(a) * r, h / 2 + Math.sin(a) * r, -0.008], 0.007, frame, 0.003, 6);
    }
    flat(outline(0), 0.024, frame, -0.014);
    flat(outline(0.022), 0.004, C.MIRROR, 0.0105);
  };
}

/** Potted greenery. */
export function plant(kind: "fig" | "snake" | "palm" | "olive" | "rubber" | "trailing" | "stems", h: number, pot: Cover, potR = 0.15, basket = false): Make {
  return (k) => {
    const ph = potR * 1.7;
    if (kind !== "stems") {
      k.turned(basket ? [[0, 0], [potR * 0.85, 0], [potR * 1.02, ph * 0.5], [potR * 0.95, ph], [potR * 0.88, ph], [potR * 0.88, ph * 0.86], [0, ph * 0.86]] : [[0, 0], [potR * 0.72, 0], [potR, ph], [potR * 0.92, ph], [potR * 0.88, ph * 0.86], [0, ph * 0.86]], pot);
      k.turned([[0, ph * 0.87], [potR * 0.88, ph * 0.87], [0, ph * 0.9]], C.SOIL);
    }
    let seed = 5;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    /** One leaf: a pointed oval, folded a little along its middle and drooping. */
    const blade = (at: V3, turn: number, tilt: number, long: number, wide: number, droop: number, cover: Cover) => {
      const n = 6;
      const points: number[] = [];
      const index: number[] = [];
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        const half = wide * Math.sin(Math.PI * Math.min(1, t * 0.94 + 0.04)) ** 0.8 * 0.5;
        const y = Math.sin(tilt) * long * t - droop * t * t * long;
        const out = Math.cos(tilt) * long * t;
        for (const s of [-1, 0, 1]) points.push(s * half, y + (s ? half * 0.35 : 0), out);
      }
      for (let i = 0; i < n; i++) for (const c of [0, 1]) {
        const q = i * 3 + c;
        index.push(q, q + 3, q + 1, q + 1, q + 3, q + 4, q, q + 1, q + 3, q + 1, q + 4, q + 3);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
      g.setIndex(index.filter((_, i) => i % 12 < 6));
      g.computeVertexNormals();
      const under = g.clone();
      under.setIndex(index.filter((_, i) => i % 12 >= 6));
      under.computeVertexNormals();
      for (const side of [g, under]) {
        side.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array((points.length / 3) * 2), 2));
        k.add(side, cover, at, [0, (turn * 180) / Math.PI, 0], true);
      }
    };
    const greens = kind === "olive" ? ["#7c8a68", "#6c7c5a"] : kind === "rubber" ? ["#2f4a35", "#3f3a30"] : kind === "snake" ? ["#4f6f4a", "#6b8558"] : ["#4d6b41", "#5f7f4c"];
    const green = (i: number) => C.leaf(greens[i % 2]);
    const bark: Cover = { part: "wood", colour: "#7d6248", roughness: 0.9 };
    if (kind === "snake") for (let i = 0; i < 16; i++) blade([(rnd() - 0.5) * potR, ph * 0.85, (rnd() - 0.5) * potR], rnd() * 6.28, 1.35 + rnd() * 0.2, (h - ph) * (0.6 + rnd() * 0.42), 0.065, 0.02, green(i));
    if (kind === "palm") for (let i = 0; i < 9; i++) {
      const a = i * 2.4;
      const [reach, top] = [potR * 1.5 * (0.7 + rnd() * 0.5), (h - ph) * (0.62 + rnd() * 0.38)];
      const line = new THREE.CatmullRomCurve3([[0, ph * 0.85, 0], [Math.sin(a) * reach * 0.25, ph + top * 0.6, Math.cos(a) * reach * 0.25], [Math.sin(a) * reach * 0.8, ph + top * 0.92, Math.cos(a) * reach * 0.8], [Math.sin(a) * reach * 1.25, ph + top * 0.82, Math.cos(a) * reach * 1.25]].map((p) => new THREE.Vector3(...(p as V3))));
      k.add(new THREE.TubeGeometry(line, 12, 0.005, 5), green(i));
      for (let j = 4; j <= 15; j++) {
        const p = line.getPoint(j / 15);
        for (const s of [-1, 1]) blade([p.x, p.y, p.z], a + s * 1.05, 0.05, 0.2 * (1.15 - j / 22), 0.022, 0.5, green(i + 1));
      }
    }
    if (kind === "fig" || kind === "rubber" || kind === "olive") {
      const stems = kind === "olive" ? 1 : 3;
      for (let i = 0; i < stems; i++) {
        const a = (i / stems) * 6.28;
        const lean = kind === "olive" ? 0 : potR * 0.35;
        const top: V3 = [Math.cos(a) * lean, h * (kind === "olive" ? 0.7 : 0.95 - i * 0.12), Math.sin(a) * lean];
        k.rod([Math.cos(a) * lean * 0.3, ph * 0.8, Math.sin(a) * lean * 0.3], top, 0.011, bark, 0.006, 8);
        if (kind === "olive") for (let j = 0; j < 120; j++) {
          const [t, r, y] = [rnd() * 6.28, Math.sqrt(rnd()) * potR * 1.35, h * 0.62 + rnd() * h * 0.36];
          const shrink = Math.sqrt(Math.max(0.1, 1 - ((y / h - 0.8) / 0.22) ** 2));
          blade([Math.cos(t) * r * shrink, y - 0.03, Math.sin(t) * r * shrink], rnd() * 6.28, 0.2 + rnd() * 0.7, 0.075, 0.02, 0.2, green(j));
        } else for (let j = 0; j < 13; j++) {
          const y = ph + 0.1 + ((top[1] - ph - 0.1) * j) / 12;
          const f = (y - ph * 0.8) / (top[1] - ph * 0.8);
          const big = kind === "fig" ? 0.23 : 0.2;
          blade([Math.cos(a) * lean * (0.3 + 0.7 * f), y, Math.sin(a) * lean * (0.3 + 0.7 * f)], j * 2.4 + i, 0.45 + rnd() * 0.5, big * (0.8 + rnd() * 0.3), big * (kind === "fig" ? 0.62 : 0.42), 0.35, green(j));
        }
      }
    }
    if (kind === "trailing") for (let i = 0; i < 46; i++) {
      const a = rnd() * 6.28;
      const y = ph * (1.12 - 0.6 * rnd());
      const r = potR * (y > ph ? rnd() * 0.9 : 1.02);
      blade([Math.sin(a) * r, y, Math.cos(a) * r], a, y > ph ? 0.8 : -0.1, 0.07, 0.05, 0.4, green(i));
    }
    if (kind === "stems") {
      k.turned([[0, 0], [potR * 0.7, 0], [potR, ph * 0.5], [potR * 0.62, ph * 1.25], [potR * 0.42, ph * 1.55], [potR * 0.5, ph * 1.7], [potR * 0.42, ph * 1.68], [potR * 0.34, ph * 1.5]], pot);
      for (let i = 0; i < 9; i++) {
        const a = i * 2.4;
        const lean = potR * (0.6 + rnd() * 1.1);
        const top: V3 = [Math.cos(a) * lean, h * (0.8 + rnd() * 0.2), Math.sin(a) * lean];
        k.rod([0, ph, 0], top, 0.0025, bark, 0.0018, 5);
        for (let j = 0; j < 5; j++) k.add(new THREE.SphereGeometry(0.012, 7, 5), C.leaf(i % 2 ? "#e6d8c0" : "#c9b08c"), [top[0] * (1 - j * 0.09) + (rnd() - 0.5) * 0.02, top[1] - j * h * 0.05, top[2] * (1 - j * 0.09)]);
      }
    }
  };
}

export const vase = (profile: Array<[number, number]>, cover: Cover): Make => (k) => k.turned(profile, cover, [0, 0, 0], undefined, 32);

export { smooth };
