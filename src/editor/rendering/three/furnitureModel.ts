import { toPlan } from "@/domain/furniture/geometry";
import { COLOURED_PART } from "@/domain/furniture/catalog";
import { FURNITURE_COLOUR_SWATCH, WORKTOP_SWATCH } from "@/domain/interior/furnitureColours";
import type { Furniture } from "@/domain/plan/types";
import type { Box } from "./houseModel";

/**
 * Simple massing for furniture in 3D: a few boxes per piece (seat, back and
 * arms for a sofa; top and legs for a table), enough to read the room at a
 * glance. Pure data in the house model's frame, like the rest of it.
 */

export type FurnitureTone = "fabric" | "cushion" | "wood" | "white" | "dark" | "worktop" | "water" | "leaf" | "linen" | "duvet" | "glass" | "paint" | "steel" | "pool" | "poolTile" | "baize" | "ember" | "screen";

type Piece = [x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, tone: FurnitureTone];

/** A top on four legs. */
function table(x: number, y: number, h: number): Piece[] {
  const leg = Math.min(0.04, x / 3, y / 3);
  return [[-x, x, -y, y, h - 0.04, h, "wood"], ...([-1, 1] as const).flatMap((a) => ([-1, 1] as const).map((b): Piece => [a > 0 ? x - leg : -x, a > 0 ? x : -x + leg, b > 0 ? y - leg : -y, b > 0 ? y : -y + leg, 0, h - 0.04, "wood"]))];
}

function pieces(item: Furniture): Piece[] {
  const x = item.width / 2;
  const y = item.depth / 2;
  const h = item.height;
  switch (item.kind) {
    case "sofa_3":
    case "sofa_2":
    case "armchair": {
      const arm = Math.min(0.18, item.width * 0.18);
      const back = Math.min(0.22, item.depth * 0.26);
      const seat = h * 0.5;
      return [
        [-x + arm, x - arm, -y, y - back, 0, seat, "fabric"],
        [-x + arm, x - arm, -y + 0.04, y - back, seat, seat + 0.08, "cushion"],
        [-x, x, y - back, y, 0, h, "fabric"],
        [-x, -x + arm, -y, y - back, 0, h * 0.72, "fabric"],
        [x - arm, x, -y, y - back, 0, h * 0.72, "fabric"],
      ];
    }
    case "coffee_table":
      return [
        [-x, x, -y, y, h - 0.04, h, "wood"],
        [-x + 0.08, x - 0.08, -y + 0.08, y - 0.08, 0, h - 0.04, "dark"],
      ];
    case "tv_unit": {
      const tv = Math.min(1.3, item.width * 0.8) / 2;
      return [
        [-x, x, -y, y, 0, h, "wood"],
        [-tv, tv, y - 0.12, y - 0.07, h + 0.05, h + 0.05 + tv * 1.12, "dark"],
        [-0.15, 0.15, y - 0.2, y - 0.02, h, h + 0.05, "dark"],
      ];
    }
    case "shelving": {
      // An open unit with a few boxes and folded things on it.
      const t = 0.025;
      const out: Piece[] = [
        [-x, -x + t, -y, y, 0, h, "wood"],
        [x - t, x, -y, y, 0, h, "wood"],
        [-x + t, x - t, y - 0.012, y, 0.06, h, "white"],
      ];
      const levels = Math.max(2, Math.round(h / 0.42));
      const rise = (h - 0.08 - t) / levels;
      for (let i = 0; i <= levels; i++) out.push([-x + t, x - t, -y, y - 0.012, 0.08 + i * rise, 0.08 + i * rise + t, "wood"]);
      const across = Math.max(1, Math.floor((item.width - 0.1) / 0.42));
      const pitch = (item.width - 2 * t) / across;
      for (let i = 0; i < levels; i++)
        for (let j = 0; j < across; j++) {
          // The same few things in the same places every time, with a gap here and there.
          const n = (i * 5 + j * 3) % 7;
          if (n === 4) continue;
          const [w, tall] = n % 2 ? [0.3, 0.2] : [0.34, 0.12];
          const [cx, z] = [-x + t + (j + 0.5) * pitch, 0.08 + i * rise + t];
          const half = Math.min(w, pitch - 0.04) / 2;
          out.push([cx - half, cx + half, -y + 0.05, y - 0.05, z, z + Math.min(tall, rise - 0.07), (["cushion", "linen", "fabric", "linen"] as const)[n % 4]]);
        }
      return out;
    }
    case "daybed":
      return [
        [-x, x, -y, y, 0, h * 0.55, "fabric"],
        [-x, x, y - 0.12, y, h * 0.55, h, "wood"],
      ];
    case "ottoman":
    case "basket":
      return [[-x, x, -y, y, 0, h, "fabric"]];
    case "side_table":
    case "console_table":
    case "dining_table":
    case "bench":
      return table(x, y, h);
    case "dining_chair":
    case "bar_stool": {
      const seat = item.kind === "bar_stool" ? h * 0.92 : h * 0.54;
      return [...table(x, y, seat), ...(item.kind === "dining_chair" ? [[-x, x, y - 0.04, y, seat, h, "wood"] as Piece] : [])];
    }
    case "dining_set_round": {
      const r = Math.min(x, y) - 0.35;
      return [
        [-r, r, -r, r, h - 0.04, h, "wood"],
        [-0.06, 0.06, -0.06, 0.06, 0, h - 0.04, "wood"],
        ...([[1, 0], [-1, 0], [0, 1], [0, -1]] as const).flatMap(([a, b]): Piece[] => {
          const [cx, cy] = [a * (r + 0.12), b * (r + 0.12)];
          return [[cx - 0.2, cx + 0.2, cy - 0.2, cy + 0.2, 0.42, 0.46, "wood"], [cx - 0.17, cx + 0.17, cy - 0.17, cy + 0.17, 0, 0.42, "dark"]];
        }),
      ];
    }
    case "bunk_bed":
      return [
        [-x, x, -y, y, 0.2, 0.42, "linen"],
        [-x, x, -y, y, h - 0.45, h - 0.23, "linen"],
        ...([-1, 1] as const).flatMap((a) => ([-1, 1] as const).map((b): Piece => [a > 0 ? x - 0.06 : -x, a > 0 ? x : -x + 0.06, b > 0 ? y - 0.06 : -y, b > 0 ? y : -y + 0.06, 0, h, "wood"])),
      ];
    case "cot":
      return [
        [-x + 0.03, x - 0.03, -y + 0.03, y - 0.03, 0.3, 0.42, "linen"],
        [-x, -x + 0.03, -y, y, 0.1, h, "wood"],
        [x - 0.03, x, -y, y, 0.1, h, "wood"],
        [-x, x, -y, -y + 0.03, 0.1, h, "wood"],
        [-x, x, y - 0.03, y, 0.1, h, "wood"],
      ];
    case "dressing_table":
      return [...table(x, y, h * 0.55), [-x * 0.4, x * 0.4, y - 0.04, y - 0.01, h * 0.58, h, "glass"]];
    case "cooker":
      return [
        [-x, x, -y, y, 0, h - 0.02, "white"],
        [-x, x, -y, y, h - 0.02, h, "dark"],
      ];
    case "floor_lamp":
    case "table_lamp":
      return [
        [-x * 0.6, x * 0.6, -y * 0.6, y * 0.6, 0, h * 0.05, "dark"],
        [-0.012, 0.012, -0.012, 0.012, 0, h * 0.75, "dark"],
        [-x * 0.8, x * 0.8, -y * 0.8, y * 0.8, h * 0.72, h, "linen"],
      ];
    case "pendant_light":
      return [
        [-0.006, 0.006, -0.006, 0.006, h * 0.3, h, "dark"],
        [-x * 0.8, x * 0.8, -y * 0.8, y * 0.8, 0, h * 0.3, "linen"],
      ];
    case "ceiling_fan":
      return [
        [-0.1, 0.1, -0.1, 0.1, 0, h, "white"],
        [-x, x, -0.07, 0.07, 0.1, 0.12, "wood"],
        [-0.07, 0.07, -y, y, 0.1, 0.12, "wood"],
      ];
    case "coat_stand":
      return [
        [-0.02, 0.02, -0.02, 0.02, 0, h, "wood"],
        [-x, x, -0.015, 0.015, h * 0.88, h * 0.9, "wood"],
        [-x * 0.8, x * 0.8, -y * 0.8, y * 0.8, 0, 0.03, "wood"],
      ];
    case "mirror":
      return [[-x, x, -y, y, 0, h, "wood"], [-x + 0.03, x - 0.03, -y - 0.002, -y + 0.004, 0.03, h - 0.03, "glass"]];
    case "wall_art":
      return [[-x, x, -y, y, 0, h, "wood"], [-x + 0.03, x - 0.03, -y - 0.002, -y + 0.004, 0.03, h - 0.03, "linen"]];
    case "bathroom_cabinet":
      return [[-x, x, -y, y, 0, h, "white"]];
    case "towel_rail":
      return [[-x, -x + 0.02, y - 0.05, y, 0, h, "steel"], [x - 0.02, x, y - 0.05, y, 0, h, "steel"], [-x + 0.03, x - 0.03, -y, y - 0.02, h * 0.3, h * 0.8, "linen"]];
    case "wall_shelf":
      return [[-x, x, -y, y, 0, 0.03, "wood"]];
    case "tabletop_plant":
      return [
        [-x * 0.6, x * 0.6, -y * 0.6, y * 0.6, 0, h * 0.4, "white"],
        [-x, x, -y, y, h * 0.4, h, "leaf"],
      ];
    case "rug":
      return [[-x, x, -y, y, 0, h, "fabric"]];
    case "books":
    case "ornament":
    case "kitchenware":
    case "vase":
    case "wall_light":
    case "wall_clock":
      return [[-x, x, -y, y, 0, h, "linen"]];
    case "cabinet":
    case "piano":
    case "room_divider":
    case "floor_clock":
    case "bookcase":
    case "wardrobe":
    case "sideboard":
    case "chest_of_drawers":
      return [[-x, x, -y, y, 0, h, "wood"]];
    case "dining_set_4":
    case "dining_set_8":
    case "dining_set_6":
    case "dining_set_10": {
      const perSide = { dining_set_4: 2, dining_set_6: 3, dining_set_8: 4, dining_set_10: 5 }[item.kind];
      const tableD = Math.max(item.depth - 0.9, 0.6) / 2;
      const tableW = (item.width - 0.1) / 2;
      const out: Piece[] = [[-tableW, tableW, -tableD, tableD, h - 0.04, h, "wood"]];
      for (const [lx, ly] of [
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
      ]) {
        const cx = lx * (tableW - 0.08);
        const cy = ly * (tableD - 0.08);
        out.push([cx - 0.03, cx + 0.03, cy - 0.03, cy + 0.03, 0, h - 0.04, "wood"]);
      }
      for (const side of [-1, 1]) {
        for (let i = 0; i < perSide; i++) {
          const cx = -tableW + (2 * tableW * (i + 0.5)) / perSide;
          const near = side * (tableD + 0.02);
          const far = side * (tableD + 0.42);
          const [y0, y1] = [Math.min(near, far), Math.max(near, far)];
          out.push([cx - 0.2, cx + 0.2, y0, y1, 0.42, 0.46, "wood"]);
          out.push([cx - 0.2, cx + 0.2, side > 0 ? y1 - 0.04 : y0, side > 0 ? y1 : y0 + 0.04, 0.46, 0.88, "wood"]);
          out.push([cx - 0.17, cx + 0.17, y0 + 0.03, y1 - 0.03, 0, 0.42, "dark"]);
        }
      }
      return out;
    }
    case "kitchen_run":
    case "kitchen_island":
    case "worktop": {
      const top = h;
      if (item.kind !== "kitchen_run")
        return [
          [-x, x, -y + 0.05, y, 0.1, top - 0.04, "white"],
          [-x, x, -y + 0.1, y, 0, 0.1, "dark"],
          [-x, x, -y, y, top - 0.04, top, "worktop"],
        ];
      // The worktop and the unit under it are built round a bowl let into them.
      const sinkX = item.width >= 1.8 ? -x + item.width * 0.3 : 0;
      const [s0, s1, f, b] = [Math.max(-x + 0.05, sinkX - 0.27), Math.min(x - 0.05, sinkX + 0.27), -y + 0.1, y - 0.13];
      const base = top - 0.19;
      const lip = 0.012;
      const out: Piece[] = [
        [-x, s0, -y + 0.05, y, 0.1, top - 0.04, "white"],
        [s1, x, -y + 0.05, y, 0.1, top - 0.04, "white"],
        [s0, s1, -y + 0.05, y, 0.1, base - 0.01, "white"],
        [s0, s1, -y + 0.05, f, base - 0.01, top - 0.04, "white"],
        [s0, s1, b, y, base - 0.01, top - 0.04, "white"],
        [-x, x, -y + 0.1, y, 0, 0.1, "dark"],
        [-x, s0, -y, y, top - 0.04, top, "worktop"],
        [s1, x, -y, y, top - 0.04, top, "worktop"],
        [s0, s1, -y, f, top - 0.04, top, "worktop"],
        [s0, s1, b, y, top - 0.04, top, "worktop"],
        [s0, s1, f, b, base - 0.01, base, "steel"],
        [s0, s0 + lip, f, b, base, top + 0.003, "steel"],
        [s1 - lip, s1, f, b, base, top + 0.003, "steel"],
        [s0 + lip, s1 - lip, f, f + lip, base, top + 0.003, "steel"],
        [s0 + lip, s1 - lip, b - lip, b, base, top + 0.003, "steel"],
        [sinkX - 0.035, sinkX + 0.035, (f + b) / 2 - 0.035, (f + b) / 2 + 0.035, base, base + 0.006, "dark"],
      ];
      {
        if (item.width >= 1.8) {
          const hobX = -x + item.width * 0.72;
          out.push([hobX - 0.29, hobX + 0.29, -y + 0.06, y - 0.06, top, top + 0.01, "dark"]);
        }
      }
      return out;
    }
    case "fridge":
    case "washing_machine":
      return [[-x, x, -y, y, 0, h, "white"]];
    case "bed_single":
    case "bed_double":
    case "bed_king": {
      const pillows = item.kind === "bed_single" ? 1 : 2;
      const pw = (item.width - 0.12 - 0.06 * (pillows - 1)) / pillows;
      const out: Piece[] = [
        [-x, x, -y, y - 0.08, 0, 0.28, "wood"],
        [-x + 0.03, x - 0.03, -y + 0.03, y - 0.1, 0.28, h, "linen"],
        [-x + 0.02, x - 0.02, -y + 0.02, y - 0.65, h, h + 0.04, "duvet"],
        [-x, x, y - 0.08, y, 0, 1, "wood"],
      ];
      for (let i = 0; i < pillows; i++) {
        const x0 = -x + 0.06 + i * (pw + 0.06);
        out.push([x0, x0 + pw, y - 0.45, y - 0.14, h, h + 0.1, "linen"]);
      }
      return out;
    }
    case "bedside_table":
      return [
        [-x, x, -y, y, 0, h, "wood"],
        [-0.08, 0.08, -0.08, 0.08, h, h + 0.32, "white"],
      ];
    case "desk":
      return [
        [-x, x, y - 0.6, y, 0.72, 0.75, "wood"],
        [-x, -x + 0.04, y - 0.6, y, 0, 0.72, "wood"],
        [x - 0.04, x, y - 0.6, y, 0, 0.72, "wood"],
        [-0.3, 0.3, y - 0.12, y - 0.08, 0.8, 1.15, "dark"],
        [-0.24, 0.24, y - 0.82, y - 0.38, 0.42, 0.48, "fabric"],
        [-0.24, 0.24, y - 0.86, y - 0.82, 0.48, 0.92, "fabric"],
        [-0.04, 0.04, y - 0.64, y - 0.56, 0, 0.42, "dark"],
      ];
    case "bath":
      return [
        [-x, x, -y, y, 0, h, "white"],
        [-x + 0.08, x - 0.08, -y + 0.08, y - 0.08, h - 0.12, h - 0.11, "water"],
      ];
    case "shower":
      return [
        [-x, x, -y, y, 0, 0.05, "white"],
        [-x, x, -y, -y + 0.01, 0.05, h, "glass"],
        [-x, -x + 0.01, -y, y, 0.05, h, "glass"],
      ];
    case "toilet":
      return [
        [-x, x, y - 0.18, y, 0, h, "white"],
        [-x * 0.85, x * 0.85, -y + 0.05, y - 0.18, 0, 0.4, "white"],
      ];
    case "basin":
      return [
        [-x, x, -y, y, 0, h - 0.06, "wood"],
        [-x, x, -y, y, h - 0.06, h, "white"],
      ];
    case "car":
      return [
        [-x, x, -y, y, 0.15, h * 0.5, "paint"],
        [-x + 0.08, x - 0.08, -y * 0.45, y * 0.35, h * 0.5, h, "glass"],
        [-x + 0.1, x - 0.1, -y * 0.4, y * 0.3, h - 0.04, h, "paint"],
      ];
    case "plant":
      return [
        [-x * 0.6, x * 0.6, -y * 0.6, y * 0.6, 0, 0.35, "wood"],
        [-x, x, -y, y, 0.35, h, "leaf"],
      ];
    case "corner_sofa": {
      const deep = Math.min(0.95, item.depth * 0.5, item.width * 0.4);
      const [back, arm, seat] = [0.22, 0.18, h * 0.5];
      return [
        [-x + deep, x - arm, y - deep, y - back, 0, seat, "fabric"],
        [-x + back, -x + deep, -y, y - back, 0, seat, "fabric"],
        [-x + deep, x - arm, y - deep + 0.04, y - back, seat, seat + 0.08, "cushion"],
        [-x + back, -x + deep, -y + 0.04, y - back, seat, seat + 0.08, "cushion"],
        [-x, x, y - back, y, 0, h, "fabric"],
        [-x, -x + back, -y, y - back, 0, h, "fabric"],
        [x - arm, x, y - deep, y - back, 0, h * 0.72, "fabric"],
      ];
    }
    case "fireplace": {
      const [open, top] = [x * 0.55, h * 0.62];
      return [
        [-x, -open, -y, y, 0, h - 0.08, "worktop"],
        [open, x, -y, y, 0, h - 0.08, "worktop"],
        [-open, open, -y, y, top, h - 0.08, "worktop"],
        [-open, open, y - 0.05, y, 0.06, top, "dark"],
        [-open, open, -y, y, 0, 0.06, "dark"],
        [-open * 0.6, open * 0.6, -y + 0.12, y - 0.12, 0.06, 0.2, "ember"],
        [-x - 0.05, x + 0.05, -y - 0.04, y, h - 0.08, h, "worktop"],
      ];
    }
    case "grand_piano": {
      const front = -y + 0.55;
      return [
        // The case in two steps, narrowing to the tail; the lid propped flat.
        [-x, x, front, front + 0.9, 0.62, h - 0.05, "dark"],
        [-x, x * 0.35, front + 0.9, y, 0.62, h - 0.05, "dark"],
        [-x + 0.08, x - 0.08, front - 0.01, front + 0.16, h - 0.05, h - 0.03, "white"],
        [-x, x, front + 0.18, front + 0.9, h - 0.05, h, "dark"],
        [-x, x * 0.35, front + 0.9, y, h - 0.05, h, "dark"],
        [-x + 0.06, -x + 0.16, front + 0.1, front + 0.2, 0, 0.62, "dark"],
        [x - 0.16, x - 0.06, front + 0.1, front + 0.2, 0, 0.62, "dark"],
        [-x * 0.4, -x * 0.4 + 0.1, y - 0.25, y - 0.15, 0, 0.62, "dark"],
        [-0.38, 0.38, -y, -y + 0.36, 0.42, 0.5, "dark"],
        [-0.34, -0.29, -y + 0.04, -y + 0.32, 0, 0.42, "dark"],
        [0.29, 0.34, -y + 0.04, -y + 0.32, 0, 0.42, "dark"],
      ];
    }
    case "freestanding_bath": {
      const rim = 0.07;
      return [
        [-x + 0.12, x - 0.12, -y + 0.08, y - 0.08, 0, 0.12, "white"],
        [-x, x, -y, -y + rim, 0.08, h, "white"],
        [-x, x, y - rim, y, 0.08, h, "white"],
        [-x, -x + rim, -y + rim, y - rim, 0.08, h, "white"],
        [x - rim, x, -y + rim, y - rim, 0.08, h, "white"],
        [-x + rim, x - rim, -y + rim, y - rim, 0.12, h - 0.14, "water"],
      ];
    }
    case "double_basin":
      return [
        [-x, x, -y + 0.04, y, 0.2, h - 0.16, "wood"],
        [-x, x, -y, y, h - 0.16, h - 0.12, "worktop"],
        [-x * 0.5 - 0.22, -x * 0.5 + 0.22, -y + 0.05, y - 0.09, h - 0.12, h, "white"],
        [x * 0.5 - 0.22, x * 0.5 + 0.22, -y + 0.05, y - 0.09, h - 0.12, h, "white"],
      ];
    case "swimming_pool": {
      // A stone edge round water let into the floor.
      const e = 0.3;
      return [
        [-x, x, -y, -y + e, 0, h, "worktop"],
        [-x, x, y - e, y, 0, h, "worktop"],
        [-x, -x + e, -y + e, y - e, 0, h, "worktop"],
        [x - e, x, -y + e, y - e, 0, h, "worktop"],
        [-x + e, x - e, -y + e, y - e, 0, h * 0.4, "pool"],
        ...[-1, 1].map((s): Piece => [x - 0.5, x + 0.05, s * 0.3 - 0.025, s * 0.3 + 0.025, 0.75, 0.8, "steel"]),
        ...[-1, 1].map((s): Piece => [x - 0.02, x + 0.03, s * 0.3 - 0.025, s * 0.3 + 0.025, 0, 0.75, "steel"]),
        ...[-1, 1].map((s): Piece => [x - 0.5, x - 0.45, s * 0.3 - 0.025, s * 0.3 + 0.025, 0, 0.75, "steel"]),
      ];
    }
    case "hot_tub": {
      const rim = 0.18;
      return [
        [-x, x, -y, -y + rim, 0, h, "wood"],
        [-x, x, y - rim, y, 0, h, "wood"],
        [-x, -x + rim, -y + rim, y - rim, 0, h, "wood"],
        [x - rim, x, -y + rim, y - rim, 0, h, "wood"],
        [-x + rim, x - rim, -y + rim, y - rim, 0.1, h - 0.1, "pool"],
      ];
    }
    case "sauna": {
      const t = 0.06;
      return [
        [-x, x, y - t, y, 0, h, "wood"],
        [-x, -x + t, -y, y - t, 0, h, "wood"],
        [x - t, x, -y, y - t, 0, h, "wood"],
        [-x, x, -y, y, h - t, h, "wood"],
        [-x + t, -x * 0.35, -y, -y + t, 0, h - t, "wood"],
        [-x * 0.35, x - t, -y, -y + 0.02, 0, h - t, "glass"],
        [-x + t, x - t, y - 0.62, y - t, 0.42, 0.48, "wood"],
        [-x + t, x - t, y - 0.4, y - t, 0.85, 0.9, "wood"],
        [x - 0.46, x - 0.12, -y + 0.12, -y + 0.44, 0, 0.65, "dark"],
      ];
    }
    case "lounger":
      return [
        [-x, x, -y, y, 0.24, 0.3, "wood"],
        [-x + 0.04, x - 0.04, -y + 0.03, y - 0.6, 0.3, h, "cushion"],
        [-x + 0.04, x - 0.04, y - 0.6, y - 0.4, 0.3, h + 0.12, "cushion"],
        [-x + 0.04, x - 0.04, y - 0.4, y - 0.2, 0.3, h + 0.26, "cushion"],
        [-x + 0.04, x - 0.04, y - 0.2, y - 0.03, 0.3, h + 0.4, "cushion"],
        ...[-1, 1].flatMap((i) => [-1, 1].map((j): Piece => [i * (x - 0.06) - 0.03, i * (x - 0.06) + 0.03, j * (y - 0.15) - 0.03, j * (y - 0.15) + 0.03, 0, 0.24, "wood"])),
      ];
    case "treadmill":
      return [
        [-x, x, -y, y, 0.04, 0.16, "steel"],
        [-x + 0.15, x - 0.15, -y + 0.04, y - 0.4, 0.16, 0.18, "dark"],
        [-x, -x + 0.07, y - 0.35, y - 0.25, 0.16, h - 0.15, "steel"],
        [x - 0.07, x, y - 0.35, y - 0.25, 0.16, h - 0.15, "steel"],
        [-x, x, y - 0.4, y - 0.2, h - 0.15, h, "dark"],
        [-x, -x + 0.05, y - 0.95, y - 0.35, h - 0.42, h - 0.37, "dark"],
        [x - 0.05, x, y - 0.95, y - 0.35, h - 0.42, h - 0.37, "dark"],
      ];
    case "exercise_bike":
      return [
        [-x, x, -y, -y + 0.08, 0, 0.08, "dark"],
        [-x, x, y - 0.08, y, 0, 0.08, "dark"],
        [-0.05, 0.05, -y + 0.04, y - 0.04, 0.08, 0.16, "steel"],
        [-0.04, 0.04, y * 0.2, y * 0.2 + 0.5, 0.18, 0.66, "dark"],
        [-0.03, 0.03, -y * 0.4 - 0.03, -y * 0.4 + 0.03, 0.16, 0.9, "steel"],
        [-0.11, 0.11, -y * 0.4 - 0.15, -y * 0.4 + 0.13, 0.9, 0.98, "dark"],
        [-0.03, 0.03, y * 0.55 - 0.03, y * 0.55 + 0.03, 0.6, h - 0.15, "steel"],
        [-0.25, 0.25, y * 0.5 - 0.04, y * 0.5 + 0.04, h - 0.15, h - 0.1, "dark"],
        [-0.15, 0.15, y * 0.62 - 0.02, y * 0.62 + 0.02, h - 0.15, h + 0.08, "dark"],
      ];
    case "weight_bench":
      return [
        [-0.14, 0.14, -y, y - 0.25, 0.4, 0.48, "dark"],
        [-0.05, 0.05, -y + 0.1, -y + 0.2, 0, 0.4, "steel"],
        [-0.05, 0.05, y - 0.5, y - 0.4, 0, 0.4, "steel"],
        [-0.5, -0.43, y - 0.32, y - 0.25, 0, h, "steel"],
        [0.43, 0.5, y - 0.32, y - 0.25, 0, h, "steel"],
        [-x, x, y - 0.38, y - 0.34, h - 0.2, h - 0.16, "steel"],
        [-x + 0.05, -x + 0.15, y - 0.56, y - 0.16, h - 0.38, h + 0.02, "dark"],
        [x - 0.15, x - 0.05, y - 0.56, y - 0.16, h - 0.38, h + 0.02, "dark"],
      ];
    case "dumbbell_rack": {
      const out: Piece[] = [
        [-x, -x + 0.06, -y, y, 0, h, "steel"],
        [x - 0.06, x, -y, y, 0, h, "steel"],
      ];
      for (const z of [0.25, 0.55, h - 0.12]) {
        out.push([-x, x, -y + 0.05, y - 0.05, z - 0.04, z, "steel"]);
        for (let s = -x + 0.17; s < x - 0.1; s += 0.24) {
          out.push([s - 0.07, s + 0.07, -y + 0.06, -y + 0.18, z, z + 0.13, "dark"], [s - 0.07, s + 0.07, y - 0.18, y - 0.06, z, z + 0.13, "dark"], [s - 0.02, s + 0.02, -y + 0.18, y - 0.18, z + 0.045, z + 0.085, "steel"]);
        }
      }
      return out;
    }
    case "exercise_mat":
      return [[-x, x, -y, y, 0, Math.max(h, 0.015), "cushion"]];
    case "cinema_screen":
      return [
        [-x, x, y - 0.06, y, 0.65, h, "dark"],
        [-x + 0.05, x - 0.05, y - 0.075, y - 0.06, 0.7, h - 0.05, "screen"],
        [-x, x, -y, y, 0, 0.35, "dark"],
      ];
    case "cinema_seats": {
      const n = Math.max(1, Math.round(item.width / 0.85));
      const out: Piece[] = [];
      for (let i = 0; i < n; i++) {
        const x0 = -x + (item.width * i) / n;
        const x1 = x0 + item.width / n;
        out.push([x0, x0 + 0.14, -y + 0.05, y - 0.18, 0, 0.62, "fabric"], [x1 - 0.14, x1, -y + 0.05, y - 0.18, 0, 0.62, "fabric"], [x0 + 0.14, x1 - 0.14, -y, y - 0.2, 0, 0.42, "fabric"], [x0 + 0.15, x1 - 0.15, -y + 0.03, y - 0.22, 0.42, 0.5, "cushion"], [x0 + 0.02, x1 - 0.02, y - 0.22, y, 0, h, "fabric"]);
      }
      return out;
    }
    case "pool_table":
      return [
        [-x, x, -y, y, h - 0.2, h - 0.03, "wood"],
        [-x + 0.13, x - 0.13, -y + 0.13, y - 0.13, h - 0.03, h - 0.02, "baize"],
        [-x, x, -y, -y + 0.13, h - 0.03, h, "wood"],
        [-x, x, y - 0.13, y, h - 0.03, h, "wood"],
        [-x, -x + 0.13, -y + 0.13, y - 0.13, h - 0.03, h, "wood"],
        [x - 0.13, x, -y + 0.13, y - 0.13, h - 0.03, h, "wood"],
        ...[-1, 1].flatMap((i) => [-1, 1].map((j): Piece => [i * (x - 0.2) - 0.07, i * (x - 0.2) + 0.07, j * (y - 0.2) - 0.07, j * (y - 0.2) + 0.07, 0, h - 0.2, "wood"])),
      ];
    case "table_tennis":
      return [
        [-x, x, -y, y, h - 0.03, h, "baize"],
        [-0.01, 0.01, -y - 0.08, y + 0.08, h, h + 0.15, "white"],
        ...[-1, 1].flatMap((i) => [-1, 1].map((j): Piece => [i * (x - 0.4) - 0.03, i * (x - 0.4) + 0.03, j * (y - 0.2) - 0.03, j * (y - 0.2) + 0.03, 0, h - 0.03, "steel"])),
      ];
    case "bar_counter": {
      const out: Piece[] = [
        [-x, x, y - 0.3, y, 0, 0.9, "white"],
        [-x, x, y - 0.32, y, 0.9, 0.94, "worktop"],
        [-x + 0.1, x - 0.1, y - 0.22, y, 1.35, 1.38, "wood"],
        [-x + 0.1, x - 0.1, y - 0.22, y, 1.75, 1.78, "wood"],
        [-x + 0.05, x - 0.05, y - 1.3, y - 0.9, 0, h - 0.05, "white"],
        [-x, x, y - 1.4, y - 0.85, h - 0.05, h, "worktop"],
      ];
      for (let s = -x + 0.25, i = 0; s < x - 0.2; s += 0.2, i++) for (const z of [1.38, 1.78]) if ((i + (z > 1.5 ? 1 : 0)) % 4) out.push([s - 0.035, s + 0.035, y - 0.14, y - 0.07, z, z + 0.26, i % 2 ? "glass" : "dark"]);
      const n = Math.max(2, Math.floor(item.width / 0.65));
      for (let i = 0; i < n; i++) {
        const cx = -x + (item.width * (i + 0.5)) / n;
        out.push([cx - 0.17, cx + 0.17, -y + 0.02, -y + 0.34, 0.72, 0.78, "fabric"], [cx - 0.025, cx + 0.025, -y + 0.155, -y + 0.205, 0, 0.72, "steel"], [cx - 0.16, cx + 0.16, -y + 0.03, -y + 0.33, 0, 0.02, "steel"]);
      }
      return out;
    }
    case "wine_rack": {
      const t = 0.03;
      const out: Piece[] = [
        [-x, -x + t, -y, y, 0, h, "wood"],
        [x - t, x, -y, y, 0, h, "wood"],
        [-x, x, y - 0.015, y, 0, h, "wood"],
      ];
      const levels = Math.max(3, Math.round(h / 0.24));
      for (let i = 0; i <= levels; i++) out.push([-x + t, x - t, -y, y, (i * (h - t)) / levels, (i * (h - t)) / levels + t, "wood"]);
      const across = Math.max(2, Math.floor((item.width - 2 * t) / 0.14));
      for (let i = 0; i < levels; i++)
        for (let j = 0; j < across; j++) {
          if ((i * 3 + j * 5) % 7 === 0) continue;
          const cx = -x + t + ((item.width - 2 * t) * (j + 0.5)) / across;
          const z = (i * (h - t)) / levels + t;
          out.push([cx - 0.04, cx + 0.04, -y + 0.03, y - 0.03, z, z + 0.08, "dark"]);
        }
      return out;
    }
  }
}

/** The parts of a piece its own colour covers. */
const COVERS: Record<NonNullable<(typeof COLOURED_PART)[Furniture["kind"]]>, readonly FurnitureTone[]> = {
  fabric: ["fabric", "cushion", "duvet"],
  fronts: ["white", "wood"],
  wood: ["wood", "white"],
  body: ["white"],
};

/** The shade one part of a piece is drawn in when the piece has its own colour or worktop. */
export function ownShade(item: Pick<Furniture, "kind" | "colour" | "top">, tone: FurnitureTone): { colour: string; roughness?: number } | null {
  if (tone === "worktop" && item.top) return { colour: WORKTOP_SWATCH[item.top].shade, roughness: WORKTOP_SWATCH[item.top].roughness };
  const part = COLOURED_PART[item.kind];
  // A bedside table's lamp and a basin's bowl stay white.
  const white = tone === "white" && (item.kind === "bedside_table" || item.kind === "basin");
  return item.colour && part && COVERS[part].includes(tone) && !white ? { colour: FURNITURE_COLOUR_SWATCH[item.colour].shade } : null;
}

/** Boxes for one piece; in a cutaway nothing rises above the cut. */
export function furnitureBoxes(item: Furniture, cap = Infinity, foot = 0): Box[] {
  const angle = (item.rotation * Math.PI) / 180;
  const out: Box[] = [];
  for (const [x0, x1, y0, y1, z0raw, z1raw, tone] of pieces(item)) {
    const [z0, z1] = [z0raw + foot, Math.min(z1raw + foot, cap)];
    if (z1 - z0 < 0.004 || x1 - x0 < 0.005 || y1 - y0 < 0.005) continue;
    out.push({
      kind: "furniture",
      tone,
      center: toPlan(item, { x: (x0 + x1) / 2, y: (y0 + y1) / 2 }),
      z0,
      length: x1 - x0,
      depth: y1 - y0,
      height: z1 - z0,
      angle,
      furnitureId: item.id,
      ...ownShade(item, tone),
    });
  }
  return out;
}
