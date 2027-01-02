import { toPlan } from "@/domain/furniture/geometry";
import type { Ring } from "@/domain/geometry/polygons";
import type { Furniture, FurnitureKind, Point2 } from "@/domain/plan/types";
import type { FurnitureMaterial } from "./style";

/**
 * Plan symbols for furniture, drawn the way architectural plans show them:
 * outlines with a few telling details (pillows on a bed, burners on a hob).
 * Parts are built in the item's own frame (centre origin, width along x,
 * back at +y) and mapped to the plan, so callers draw plain rings.
 */

/** What each part is made of; renderers colour it by the interior style (scene/style.ts). */
export type SymbolTone = FurnitureMaterial | "none";

export interface SymbolPart {
  ring: Ring;
  tone: SymbolTone;
  /** Open polylines are stroked only. */
  closed: boolean;
}

type Local = SymbolPart;

const rect = (x0: number, y0: number, x1: number, y1: number, tone: SymbolTone = "white", radius = 0): Local => {
  const [a, b] = [Math.min(x0, x1), Math.max(x0, x1)];
  const [c, d] = [Math.min(y0, y1), Math.max(y0, y1)];
  const r = Math.min(radius, (b - a) / 2, (d - c) / 2);
  if (r <= 0.001) {
    return { ring: [{ x: a, y: c }, { x: b, y: c }, { x: b, y: d }, { x: a, y: d }], tone, closed: true };
  }
  const ring: Ring = [];
  const corners: Array<[number, number, number]> = [
    [b - r, c + r, -Math.PI / 2],
    [b - r, d - r, 0],
    [a + r, d - r, Math.PI / 2],
    [a + r, c + r, Math.PI],
  ];
  for (const [cx, cy, start] of corners) {
    for (let i = 0; i <= 4; i++) {
      const t = start + (i / 4) * (Math.PI / 2);
      ring.push({ x: cx + Math.cos(t) * r, y: cy + Math.sin(t) * r });
    }
  }
  return { ring, tone, closed: true };
};

const ellipse = (cx: number, cy: number, rx: number, ry: number, tone: SymbolTone = "white", steps = 20): Local => ({
  ring: Array.from({ length: steps }, (_, i) => {
    const t = (i / steps) * Math.PI * 2;
    return { x: cx + Math.cos(t) * rx, y: cy + Math.sin(t) * ry };
  }),
  tone,
  closed: true,
});

const line = (...points: Array<[number, number]>): Local => ({ ring: points.map(([x, y]) => ({ x, y })), tone: "none", closed: false });

/** Sofas and armchairs: a back, two arms and seat cushions. */
function seating(w: number, d: number, seats: number): Local[] {
  const x = w / 2;
  const y = d / 2;
  const arm = Math.min(0.18, w * 0.18);
  const back = Math.min(0.22, d * 0.26);
  const parts = [rect(-x, -y, x, y, "fabric", 0.08), rect(-x + arm, y - back, x - arm, y, "fabric", 0.04), rect(-x, -y, -x + arm, y, "fabric", 0.06), rect(x - arm, -y, x, y, "fabric", 0.06)];
  const inner = w - 2 * arm;
  for (let i = 0; i < seats; i++) {
    const x0 = -x + arm + (inner * i) / seats;
    parts.push(rect(x0 + 0.02, -y + 0.05, x0 + inner / seats - 0.02, y - back - 0.02, "cushion", 0.05));
  }
  return parts;
}

function bed(w: number, d: number, pillows: number): Local[] {
  const x = w / 2;
  const y = d / 2;
  const parts = [rect(-x, -y, x, y, "wood", 0.04), rect(-x + 0.04, -y + 0.04, x - 0.04, y - 0.08, "linen", 0.04)];
  // Headboard.
  parts.push(rect(-x, y - 0.08, x, y, "fabric"));
  const gap = 0.06;
  const pw = (w - 0.12 - gap * (pillows - 1)) / pillows;
  for (let i = 0; i < pillows; i++) {
    const x0 = -x + 0.06 + i * (pw + gap);
    parts.push(rect(x0, y - 0.45, x0 + pw, y - 0.14, "white", 0.06));
  }
  // The turned-down duvet.
  parts.push(rect(-x + 0.04, -y + 0.04, x - 0.04, y - 0.62, "duvet", 0.03), line([-x + 0.04, y - 0.78], [x - 0.04, y - 0.78]));
  return parts;
}

function dining(w: number, d: number, perSide: number): Local[] {
  const chair = 0.42;
  const tableD = Math.max(d - 2 * 0.45, 0.6);
  const tableW = w - 0.1;
  const parts: Local[] = [];
  for (const side of [-1, 1]) {
    for (let i = 0; i < perSide; i++) {
      const cx = -tableW / 2 + (tableW * (i + 0.5)) / perSide;
      const cy = side * (tableD / 2 + 0.16);
      parts.push(rect(cx - chair / 2, cy - 0.2, cx + chair / 2, cy + 0.2, "fabric", 0.06));
      parts.push(line([cx - chair / 2 + 0.04, cy + side * 0.16], [cx + chair / 2 - 0.04, cy + side * 0.16]));
    }
  }
  parts.push(rect(-tableW / 2, -tableD / 2, tableW / 2, tableD / 2, "wood", 0.03));
  return parts;
}

function kitchenRun(w: number, d: number): Local[] {
  const x = w / 2;
  const y = d / 2;
  const parts = [rect(-x, -y, x, y, "worktop"), line([-x, -y + 0.04], [x, -y + 0.04])];
  // Unit joints every 600 mm.
  for (let s = -x + 0.6; s < x - 0.05; s += 0.6) parts.push(line([s, -y + 0.04], [s, y]));
  // A sink a third of the way along, and a hob two thirds along when there is room.
  const sinkX = w >= 1.8 ? -x + w * 0.3 : 0;
  parts.push(rect(sinkX - 0.3, -y + 0.1, sinkX + 0.3, y - 0.1, "metal", 0.05), ellipse(sinkX, 0.02, 0.025, 0.025, "dark", 10));
  if (w >= 1.8) {
    const hobX = -x + w * 0.72;
    parts.push(rect(hobX - 0.29, -y + 0.06, hobX + 0.29, y - 0.06, "dark", 0.02));
    for (const [dx, dy, r] of [
      [-0.14, -0.11, 0.07],
      [0.14, -0.11, 0.06],
      [-0.14, 0.11, 0.06],
      [0.14, 0.11, 0.08],
    ]) {
      parts.push(ellipse(hobX + dx, dy, r, r, "none", 14));
    }
  }
  return parts;
}

/** An L: a long back, and a chaise coming forward on the left. */
function cornerSofa(w: number, d: number): Local[] {
  const x = w / 2;
  const y = d / 2;
  const deep = Math.min(0.95, d * 0.5, w * 0.4);
  const back = 0.22;
  const parts = [rect(-x, y - deep, x, y, "fabric", 0.08), rect(-x, -y, -x + deep, y, "fabric", 0.08), rect(-x + 0.02, y - back, x - 0.02, y - 0.01, "fabric", 0.05), rect(-x + 0.01, -y + 0.02, -x + back, y - 0.02, "fabric", 0.05), rect(x - 0.18, y - deep, x, y, "fabric", 0.06)];
  const inner = w - deep - 0.18;
  const seats = Math.max(1, Math.round(inner / 0.8));
  for (let i = 0; i < seats; i++) parts.push(rect(-x + deep + (inner * i) / seats + 0.02, y - deep + 0.05, -x + deep + (inner * (i + 1)) / seats - 0.02, y - back - 0.02, "cushion", 0.05));
  parts.push(rect(-x + back + 0.02, -y + 0.06, -x + deep - 0.04, y - back - 0.02, "cushion", 0.05));
  return parts;
}

/** Rows of chairs side by side, each with arms and a back. */
function seatRow(w: number, d: number): Local[] {
  const n = Math.max(1, Math.round(w / 0.85));
  const parts: Local[] = [];
  for (let i = 0; i < n; i++) {
    const x0 = -w / 2 + (w * i) / n;
    const x1 = x0 + w / n;
    parts.push(rect(x0 + 0.01, -d / 2, x1 - 0.01, d / 2, "fabric", 0.08), rect(x0 + 0.15, -d / 2 + 0.04, x1 - 0.15, d / 2 - 0.24, "cushion", 0.05), rect(x0 + 0.1, d / 2 - 0.2, x1 - 0.1, d / 2 - 0.03, "cushion", 0.05));
  }
  return parts;
}

/** A pool: a stone edge, the water, steps at one end and lanes of light on the water. */
function pool(w: number, d: number): Local[] {
  const x = w / 2;
  const y = d / 2;
  const e = 0.3;
  const parts = [rect(-x, -y, x, y, "worktop", 0.04), rect(-x + e, -y + e, x - e, y - e, "pool", 0.03)];
  for (let i = 1; i <= 3; i++) parts.push(line([-x + e + i * 0.3, -y + e], [-x + e + i * 0.3, y - e]));
  const from = -x + e + 1.7;
  for (let i = 0; i < 3; i++) {
    const at = -y + e + ((d - 2 * e) * (i + 1)) / 4;
    const shift = (i % 2) * 0.5;
    if (x - e - 0.5 - from > 0.8) parts.push(line([from + shift, at], [Math.min(from + shift + (w - 2 * e) * 0.35, x - e - 0.3), at]));
  }
  return parts;
}

function symbolParts(kind: FurnitureKind, w: number, d: number): Local[] {
  const x = w / 2;
  const y = d / 2;
  switch (kind) {
    case "sofa_3":
      return seating(w, d, 3);
    case "sofa_2":
      return seating(w, d, 2);
    case "armchair":
      return seating(w, d, 1);
    case "coffee_table":
      return [rect(-x, -y, x, y, "wood", 0.05), rect(-x + 0.06, -y + 0.06, x - 0.06, y - 0.06, "none", 0.03)];
    case "tv_unit":
      return [rect(-x, -y, x, y, "wood"), rect(-x * 0.75, y - 0.14, x * 0.75, y - 0.07, "dark")];
    case "dining_set_8":
      return dining(w, d, 4);
    case "dining_set_round": {
      const r = Math.min(x, y) - 0.38;
      return [
        ...[[1, 0], [-1, 0], [0, 1], [0, -1]].map(([a, b]) => rect(a * (r + 0.14) - 0.2, b * (r + 0.14) - 0.2, a * (r + 0.14) + 0.2, b * (r + 0.14) + 0.2, "fabric", 0.08)),
        ellipse(0, 0, r, r, "wood", 32),
      ];
    }
    case "daybed":
      return [rect(-x, -y, x, y, "wood", 0.03), rect(-x + 0.05, -y + 0.03, x - 0.05, y - 0.1, "fabric", 0.05), rect(-x + 0.08, -y + 0.1, -x + 0.45, y - 0.15, "cushion", 0.06)];
    case "ottoman":
      return [rect(-x, -y, x, y, "fabric", 0.1), rect(-x + 0.05, -y + 0.05, x - 0.05, y - 0.05, "cushion", 0.08)];
    case "side_table":
      return [ellipse(0, 0, x, y, "wood", 24), ellipse(0, 0, x * 0.85, y * 0.85, "none", 24)];
    case "console_table":
    case "dining_table":
    case "dressing_table":
    case "bench":
      return [rect(-x, -y, x, y, "wood", 0.03), rect(-x + 0.04, -y + 0.04, x - 0.04, y - 0.04, "none", 0.02)];
    case "cabinet":
      return [rect(-x, -y, x, y, "wood"), line([0, -y], [0, y]), line([-x, -y + 0.05], [x, -y + 0.05])];
    case "piano":
      return [rect(-x, -y, x, y, "wood"), rect(-x + 0.06, -y + 0.02, x - 0.06, -y + 0.17, "white"), line([-x, -y + 0.22], [x, -y + 0.22])];
    case "dining_chair":
      return [rect(-x, -y, x, y, "fabric", 0.06), rect(-x + 0.02, y - 0.07, x - 0.02, y, "wood", 0.02)];
    case "bar_stool":
      return [ellipse(0, 0, x, y, "fabric", 20), ellipse(0, 0, x * 0.75, y * 0.75, "none", 20)];
    case "cooker":
      return [rect(-x, -y, x, y, "dark", 0.02), line([-x, -y + 0.05], [x, -y + 0.05]), ...[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([a, b]) => ellipse(a * x * 0.45, b * y * 0.42 + 0.02, 0.08, 0.08, "metal", 14))];
    case "bunk_bed":
      return [...bed(w, d, 1), rect(-x, -y + 0.25, -x + 0.09, -y + 0.75, "wood")];
    case "cot":
      return [rect(-x, -y, x, y, "wood", 0.03), rect(-x + 0.05, -y + 0.05, x - 0.05, y - 0.05, "linen", 0.03)];
    case "coat_stand":
      return [ellipse(0, 0, x * 0.75, y * 0.75, "none", 20), line([-x, 0], [x, 0]), line([0, -y], [0, y]), ellipse(0, 0, 0.04, 0.04, "wood", 10)];
    case "room_divider":
      return [line([-x, -y], [-x / 3, y], [x / 3, -y], [x, y])];
    case "floor_clock":
      return [rect(-x, -y, x, y, "wood"), ellipse(0, 0, y * 0.7, y * 0.7, "linen", 16), line([0, 0], [0, y * 0.5])];
    case "basket":
    case "vase":
      return [ellipse(0, 0, x, y, "linen", 20), ellipse(0, 0, x * 0.65, y * 0.65, "none", 16)];
    case "floor_lamp":
    case "table_lamp":
      return [ellipse(0, 0, x, y, "linen", 20), ellipse(0, 0, x * 0.2, y * 0.2, "dark", 10)];
    case "pendant_light":
      return [ellipse(0, 0, x, y, "none", 24), line([-x, 0], [x, 0]), line([0, -y], [0, y])];
    case "ceiling_fan":
      return [ellipse(0, 0, x, y, "none", 32), rect(-x, -0.06, x, 0.06, "none"), rect(-0.06, -y, 0.06, y, "none"), ellipse(0, 0, 0.1, 0.1, "none", 14)];
    case "wall_light":
      return [ellipse(0, 0, x, y, "linen", 14)];
    case "rug":
      return [rect(-x, -y, x, y, "linen"), rect(-x + 0.1, -y + 0.1, x - 0.1, y - 0.1, "none")];
    case "mirror":
      return [rect(-x, -y, x, y, "metal")];
    case "wall_art":
    case "wall_clock":
      return [rect(-x, -y, x, y, "dark")];
    case "kitchenware":
      return [rect(-x, -y, x, y, "metal", 0.03)];
    case "towel_rail":
      return [rect(-x, -y, x, y, "linen", 0.01)];
    case "bathroom_cabinet":
    case "wall_shelf":
      return [rect(-x, -y, x, y, "wood")];
    case "books":
      return [rect(-x, -y, x, y, "cushion"), line([-x / 3, -y], [-x / 3, y]), line([x / 3, -y], [x / 3, y])];
    case "ornament":
      return [ellipse(0, 0, x, y, "metal", 14)];
    case "tabletop_plant":
      return [ellipse(0, 0, x, y, "leaf", 12), ellipse(0, 0, x * 0.5, y * 0.5, "leaf", 10)];
    case "bookcase":
    case "shelving": {
      const parts = [rect(-x, -y, x, y, "wood")];
      for (let s = -x + 0.5; s < x - 0.1; s += 0.5) parts.push(line([s, -y], [s, y]));
      parts.push(line([-x, -y + 0.06], [x, -y + 0.06]));
      return parts;
    }
    case "dining_set_4":
      return dining(w, d, 2);
    case "dining_set_6":
      return dining(w, d, 3);
    case "sideboard":
    case "chest_of_drawers":
      return [rect(-x, -y, x, y, "wood"), line([-x / 3, -y], [-x / 3, y]), line([x / 3, -y], [x / 3, y]), line([-x, -y + 0.05], [x, -y + 0.05])];
    case "kitchen_run":
      return kitchenRun(w, d);
    case "kitchen_island":
      return [rect(-x, -y, x, y, "worktop", 0.03), line([-x, -y + 0.3], [x, -y + 0.3]), rect(-0.25, y - 0.42, 0.25, y - 0.08, "metal", 0.05)];
    case "worktop":
      return [rect(-x, -y, x, y, "worktop"), line([-x, -y + 0.04], [x, -y + 0.04])];
    case "fridge":
      return [rect(-x, -y, x, y, "metal", 0.03), line([-x, -y + 0.06], [x, -y + 0.06]), line([-x + 0.06, -y + 0.06], [x - 0.06, y - 0.04])];
    case "bed_single":
      return bed(w, d, 1);
    case "bed_double":
    case "bed_king":
      return bed(w, d, 2);
    case "bedside_table":
      return [rect(-x, -y, x, y, "wood", 0.03), ellipse(0, 0.02, Math.min(x, y) * 0.55, Math.min(x, y) * 0.55, "linen", 16)];
    case "wardrobe": {
      const parts = [rect(-x, -y, x, y, "wood"), line([-x + 0.05, 0], [x - 0.05, 0])];
      for (let s = -x + 0.12; s < x - 0.08; s += 0.14) parts.push(line([s - 0.03, -0.16], [s + 0.03, 0.16]));
      return parts;
    }
    case "desk":
      return [
        rect(-x, y - 0.6, x, y, "wood"),
        rect(-0.3, y - 0.12, 0.3, y - 0.07, "dark"),
        rect(-0.24, y - 0.82, 0.24, y - 0.36, "fabric", 0.08),
        line([-0.2, y - 0.8], [0.2, y - 0.8]),
      ];
    case "bath":
      return [rect(-x, -y, x, y, "white", 0.03), rect(-x + 0.08, -y + 0.08, x - 0.08, y - 0.08, "water", Math.min(y - 0.08, 0.25)), ellipse(x - 0.22, 0, 0.03, 0.03, "dark", 10)];
    case "shower":
      return [rect(-x, -y, x, y, "water"), line([-x, -y], [x, y]), line([-x, y], [x, -y]), ellipse(0, 0, 0.05, 0.05, "metal", 12)];
    case "toilet":
      return [rect(-x, y - 0.18, x, y, "white", 0.03), ellipse(0, y - 0.18 - (d - 0.2) / 2, x * 0.85, (d - 0.2) / 2, "white"), ellipse(0, y - 0.2 - (d - 0.2) / 2, x * 0.55, (d - 0.2) / 2 - 0.07, "water")];
    case "basin":
      return [rect(-x, -y, x, y, "white", 0.03), ellipse(0, -0.02, x * 0.65, y * 0.6, "water"), ellipse(0, y - 0.07, 0.025, 0.025, "dark", 10)];
    case "washing_machine":
      return [rect(-x, -y, x, y, "white", 0.03), line([-x, y - 0.1], [x, y - 0.1]), ellipse(0, -0.05, Math.min(x, y) * 0.68, Math.min(x, y) * 0.68, "metal"), ellipse(0, -0.05, Math.min(x, y) * 0.48, Math.min(x, y) * 0.48, "none")];
    case "car":
      return [
        rect(-x, -y, x, y, "metal", 0.35),
        rect(-x + 0.15, -y * 0.45, x - 0.15, y * 0.35, "white", 0.2),
        line([-x + 0.2, -y * 0.45], [x - 0.2, -y * 0.45]),
        line([-x + 0.2, y * 0.35], [x - 0.2, y * 0.35]),
      ];
    case "plant": {
      const r = Math.min(x, y);
      const parts: Local[] = [];
      for (let i = 0; i < 6; i++) {
        const t = (i / 6) * Math.PI * 2;
        parts.push(ellipse(Math.cos(t) * r * 0.45, Math.sin(t) * r * 0.45, r * 0.5, r * 0.5, "leaf", 12));
      }
      parts.push(ellipse(0, 0, r * 0.35, r * 0.35, "leaf", 14));
      return parts;
    }
    case "corner_sofa":
      return cornerSofa(w, d);
    case "fireplace":
      return [rect(-x, -y, x, y, "worktop"), rect(-x * 0.55, -y + 0.02, x * 0.55, y - 0.08, "dark"), line([-x * 0.4, -y + 0.1], [x * 0.4, -y + 0.1])];
    case "grand_piano": {
      const body = -y + 0.55;
      const ring: Ring = [{ x: -x, y: body }, { x, y: body }, { x, y: body + 0.6 }];
      // The curved side, narrowing to the tail.
      for (let i = 1; i <= 8; i++) {
        const t = i / 8;
        ring.push({ x: x - (x * 1.05) * (0.5 - 0.5 * Math.cos(Math.PI * t)), y: body + 0.6 + (y - body - 0.6) * t });
      }
      ring.push({ x: -x, y });
      return [{ ring, tone: "dark", closed: true }, rect(-x + 0.08, body + 0.04, x - 0.08, body + 0.2, "white"), rect(-0.38, -y, 0.38, -y + 0.36, "fabric", 0.05)];
    }
    case "dining_set_10":
      return dining(w, d, 5);
    case "freestanding_bath":
      return [ellipse(0, 0, x, y, "white", 32), ellipse(0, 0, x - 0.09, y - 0.09, "water", 32), ellipse(0, 0, 0.03, 0.03, "dark", 10)];
    case "double_basin":
      return [rect(-x, -y, x, y, "worktop", 0.03), ...[-0.5, 0.5].flatMap((s) => [ellipse(s * x, -0.02, Math.min(0.24, x * 0.38), y * 0.6, "water"), ellipse(s * x, y - 0.07, 0.025, 0.025, "dark", 10)])];
    case "swimming_pool":
      return pool(w, d);
    case "hot_tub": {
      const r = Math.min(x, y);
      const parts = [rect(-x, -y, x, y, "wood", 0.25), ellipse(0, 0, r - 0.16, r - 0.16, "pool", 32)];
      for (let i = 0; i < 6; i++) parts.push(ellipse(Math.cos((i * Math.PI) / 3) * (r - 0.36), Math.sin((i * Math.PI) / 3) * (r - 0.36), 0.04, 0.04, "white", 10));
      return parts;
    }
    case "sauna": {
      const parts = [rect(-x, -y, x, y, "wood"), rect(-x + 0.06, -y + 0.06, x - 0.06, y - 0.06, "cushion"), rect(-x + 0.06, y - 0.62, x - 0.06, y - 0.06, "wood")];
      for (let s = y - 0.5; s < y - 0.1; s += 0.12) parts.push(line([-x + 0.06, s], [x - 0.06, s]));
      parts.push(rect(x - 0.46, -y + 0.1, x - 0.1, -y + 0.44, "dark"), rect(-0.35, -y, 0.35, -y + 0.06, "white"));
      return parts;
    }
    case "lounger":
      return [rect(-x, -y, x, y, "wood", 0.05), rect(-x + 0.05, -y + 0.05, x - 0.05, y - 0.62, "cushion", 0.04), rect(-x + 0.05, y - 0.6, x - 0.05, y - 0.05, "cushion", 0.04)];
    case "treadmill":
      return [rect(-x, -y, x, y, "metal", 0.06), rect(-x + 0.17, -y + 0.08, x - 0.17, y - 0.42, "dark", 0.02), rect(-x + 0.06, y - 0.32, x - 0.06, y - 0.12, "dark", 0.04)];
    case "exercise_bike":
      return [rect(-0.09, -y + 0.1, 0.09, y - 0.1, "metal", 0.05), rect(-x, -y, x, -y + 0.1, "dark", 0.03), rect(-x, y - 0.1, x, y, "dark", 0.03), ellipse(0, -y * 0.45, 0.14, 0.17, "dark", 16), rect(-0.25, y * 0.35, 0.25, y * 0.35 + 0.07, "dark", 0.03)];
    case "weight_bench":
      return [rect(-0.15, -y, 0.15, y - 0.2, "fabric", 0.05), rect(-x, y - 0.32, x, y - 0.27, "metal"), ...[-1, 1].flatMap((s) => [rect(s * (x - 0.05), y - 0.5, s * (x - 0.16), y - 0.09, "dark", 0.03), rect(s * 0.5, y - 0.4, s * 0.42, y - 0.18, "metal")])];
    case "dumbbell_rack": {
      const parts = [rect(-x, -y, x, y, "metal", 0.03)];
      for (let s = -x + 0.17; s < x - 0.1; s += 0.26) parts.push(rect(s - 0.07, -y + 0.07, s + 0.07, -0.02, "dark", 0.03), rect(s - 0.07, 0.05, s + 0.07, y - 0.05, "dark", 0.03));
      return parts;
    }
    case "exercise_mat":
      return [rect(-x, -y, x, y, "duvet", 0.04), line([-x, y - 0.16], [x, y - 0.16])];
    case "cinema_screen":
      return [rect(-x, y - 0.08, x, y, "dark"), rect(-x + 0.05, y - 0.13, x - 0.05, y - 0.08, "white")];
    case "cinema_seats":
      return seatRow(w, d);
    case "pool_table":
      return [rect(-x, -y, x, y, "wood", 0.06), rect(-x + 0.13, -y + 0.13, x - 0.13, y - 0.13, "leaf"), ...[-1, 0, 1].flatMap((i) => [-1, 1].map((j) => ellipse(i * (x - 0.12), j * (y - 0.12), 0.06, 0.06, "dark", 12))), ellipse(-x * 0.45, 0, 0.03, 0.03, "white", 10)];
    case "table_tennis":
      return [rect(-x, -y, x, y, "leaf"), line([-x, 0], [x, 0]), rect(-0.015, -y - 0.05, 0.015, y + 0.05, "white")];
    case "bar_counter": {
      // Shelves on the wall, the walk behind, the counter, and stools in front.
      const parts = [rect(-x, y - 0.3, x, y, "wood"), rect(-x, y - 1.35, x, y - 0.85, "worktop", 0.03), line([-x, y - 0.12], [x, y - 0.12])];
      const n = Math.max(2, Math.floor(w / 0.65));
      for (let i = 0; i < n; i++) parts.push(ellipse(-x + (w * (i + 0.5)) / n, -y + 0.18, 0.17, 0.17, "fabric", 16));
      return parts;
    }
    case "wine_rack": {
      const parts = [rect(-x, -y, x, y, "wood")];
      for (let s = -x + 0.1; s < x - 0.05; s += 0.12) parts.push(ellipse(s, -y + 0.1, 0.035, 0.035, "dark", 8));
      parts.push(line([-x, 0.03], [x, 0.03]));
      return parts;
    }
  }
}

/** A piece's symbol on the plan, plus its footprint outline. */
export function furnitureSymbol(item: Pick<Furniture, "kind" | "position" | "rotation" | "width" | "depth">): { outline: Ring; parts: SymbolPart[] } {
  const map = (p: Point2) => toPlan(item, p);
  const x = item.width / 2;
  const y = item.depth / 2;
  return {
    outline: [map({ x: -x, y: -y }), map({ x, y: -y }), map({ x, y }), map({ x: -x, y })],
    parts: symbolParts(item.kind, item.width, item.depth).map((part) => ({ ...part, ring: part.ring.map(map) })),
  };
}

/**
 * The rug a piece usually stands on, in plan coordinates: round a coffee
 * table (reaching under the sofa's front), under the foot of a bed. Null for
 * everything else.
 */
export function furnitureRug(item: Pick<Furniture, "kind" | "position" | "rotation" | "width" | "depth">): Ring | null {
  const x = item.width / 2;
  const y = item.depth / 2;
  const r =
    item.kind === "coffee_table" ? [-x - 0.75, -y - 0.6, x + 0.75, y + 0.6]
    : item.kind === "bed_double" || item.kind === "bed_king" ? [-x - 0.55, -y - 0.5, x + 0.55, y - 0.65]
    : item.kind === "bed_single" ? [-x - 0.4, -y - 0.45, x + 0.4, y - 0.65]
    : null;
  if (!r) return null;
  const [x0, y0, x1, y1] = r;
  return [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ].map((p) => toPlan(item, p));
}

/** The symbol in its own frame, for catalog thumbnails: back at the top of the picture. */
export function furnitureSymbolLocal(kind: FurnitureKind, width: number, depth: number): SymbolPart[] {
  return symbolParts(kind, width, depth);
}
