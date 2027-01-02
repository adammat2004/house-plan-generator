import * as THREE from "three";
import { TILE_SHADE } from "@/domain/interior/fittings";
import type { RoomFittings, WorktopMaterial } from "@/domain/plan/types";
import { canvasOf, random, textureOf } from "./interiorTextures";

/**
 * Wall tiles, splashbacks and worktops, drawn on canvases at true scale: each
 * tile a shade off its neighbours, with grout let in between them, and stone
 * with its veins. Every one has a height map as well, so light catches the
 * edges of the tiles and glazed ones aren't all quite level.
 */

export type WallTile = NonNullable<RoomFittings["tiles"]>;
export interface Surface {
  map: THREE.Texture | null;
  bumpMap?: THREE.Texture | null;
  bumpScale?: number;
  roughness: number;
}

type G = CanvasRenderingContext2D;
type Rnd = () => number;
const PX = 500;

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const shaded = (hex: string, by: number) => `rgb(${channels(hex).map((c) => Math.max(0, Math.min(255, Math.round(c * (1 + by))))).join(",")})`;

interface Look {
  colour: string;
  grout: string;
  /** How far tiles stray from their colour, and how unevenly glaze lies on each. */
  vary: number;
  glaze?: number;
  /** Width of the grout, px. */
  gap?: number;
  paint?: (g: G, w: number, h: number, rnd: Rnd) => void;
}

/** A picture and its height map side by side, each tile drawn once in both. */
function laid(width: number, height: number, look: Look, seed: number, tiles: (put: (outline: Array<[number, number]>) => void) => void): { map: THREE.Texture; bump: THREE.Texture } | null {
  const [W, H] = [Math.round(width * PX), Math.round(height * PX)];
  const [a, b] = [canvasOf(W, H), canvasOf(W, H)];
  if (!a || !b) return null;
  const [[colour, g], [relief, r]] = [a, b];
  g.fillStyle = look.grout;
  g.fillRect(0, 0, W, H);
  r.fillStyle = "#303030";
  r.fillRect(0, 0, W, H);
  const rnd = random(seed);
  const gap = (look.gap ?? 2) / 2;
  tiles((outline) => {
    const px = outline.map(([x, y]): [number, number] => [x * PX, y * PX]);
    const [xs, ys] = [px.map((p) => p[0]), px.map((p) => p[1])];
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const [cx, cy] = [(x0 + x1) / 2, (y0 + y1) / 2];
    // Drawn a little small, leaving the grout to show.
    const [kx, ky] = [1 - (2 * gap) / (x1 - x0), 1 - (2 * gap) / (y1 - y0)];
    const tone = (rnd() - 0.5) * 2 * look.vary;
    const [lean, glaze] = [rnd() * Math.PI * 2, look.glaze ?? 0];
    const own = Math.floor(rnd() * 1e6);
    for (const ox of [-W, 0, W]) for (const oy of [-H, 0, H]) {
      if (x1 + ox < 0 || x0 + ox > W || y1 + oy < 0 || y0 + oy > H) continue;
      const path = (c: G) => {
        c.beginPath();
        px.forEach(([x, y], i) => c[i ? "lineTo" : "moveTo"](cx + (x - cx) * kx + ox, cy + (y - cy) * ky + oy));
        c.closePath();
      };
      const across = (c: G, from: string, to: string) => {
        const [dx, dy] = [(Math.cos(lean) * (x1 - x0)) / 2, (Math.sin(lean) * (y1 - y0)) / 2];
        const fill = c.createLinearGradient(cx - dx + ox, cy - dy + oy, cx + dx + ox, cy + dy + oy);
        fill.addColorStop(0, from);
        fill.addColorStop(1, to);
        c.fillStyle = fill;
        c.fill();
      };
      path(g);
      across(g, shaded(look.colour, tone - glaze), shaded(look.colour, tone + glaze));
      if (look.paint) {
        g.save();
        g.clip();
        g.translate(x0 + ox, y0 + oy);
        look.paint(g, x1 - x0, y1 - y0, random(own));
        g.restore();
      }
      path(r);
      const tilt = Math.round(glaze * 220);
      across(r, `rgb(${200 - tilt},${200 - tilt},${200 - tilt})`, `rgb(${200 + tilt},${200 + tilt},${200 + tilt})`);
    }
  });
  return { map: textureOf(colour, width, height), bump: textureOf(relief, width, height, false) };
}

const rectangle = (x: number, y: number, w: number, h: number): Array<[number, number]> => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
/** Rows of tiles, every other one moved along by half a tile when `brick`. */
const grid = (w: number, h: number, cols: number, rows: number, brick = false) => (put: (o: Array<[number, number]>) => void) => {
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) put(rectangle((c + (brick && r % 2 ? 0.5 : 0)) * w, r * h, w, h));
};

/** Stone's veins: a few long wandering lines, soft and sharp together. */
function veins(g: G, w: number, h: number, rnd: Rnd, ink: string, count: number) {
  for (let i = 0; i < count; i++) {
    let [x, y, way] = [rnd() * w, rnd() * h, 0.55 + rnd() * 0.35];
    const line: Array<[number, number]> = [[x, y]];
    const step = Math.max(6, Math.min(w, h) / 14);
    for (let s = 0; s < 34; s++) {
      way += (rnd() - 0.5) * 0.42 + (0.72 - way) * 0.12;
      x += Math.cos(way) * step;
      y += Math.sin(way) * step;
      line.push([x, y]);
    }
    for (const [wide, strength] of [[22, 0.035], [8, 0.05], [1.2, 0.17]] as const) {
      g.strokeStyle = `rgba(${ink}, ${strength * (0.5 + rnd() * 0.9)})`;
      g.lineWidth = wide * (0.6 + rnd() * 0.8);
      g.beginPath();
      line.forEach(([px, py], k) => g[k ? "lineTo" : "moveTo"](px, py));
      g.stroke();
    }
  }
}
function clouds(g: G, w: number, h: number, rnd: Rnd, ink: string, count: number, strength: number) {
  for (let i = 0; i < count; i++) {
    const [x, y, r] = [rnd() * w, rnd() * h, (0.12 + rnd() * 0.3) * Math.max(w, h)];
    const fill = g.createRadialGradient(x, y, 0, x, y, r);
    fill.addColorStop(0, `rgba(${ink}, ${strength * rnd()})`);
    fill.addColorStop(1, `rgba(${ink}, 0)`);
    g.fillStyle = fill;
    g.fillRect(0, 0, w, h);
  }
}
/** Chips of stone set in a pale ground. */
function chips(g: G, w: number, h: number, rnd: Rnd, colours: readonly string[], count: number, size: number) {
  for (let i = 0; i < count; i++) {
    const [x, y, r] = [rnd() * w, rnd() * h, size * (0.35 + rnd() * rnd() * 1.4)];
    g.fillStyle = colours[Math.floor(rnd() * colours.length)];
    g.beginPath();
    const turn = rnd() * 6;
    for (let k = 0; k < 5; k++) {
      const a = turn + (k * Math.PI * 2) / 5;
      const d = r * (0.65 + rnd() * 0.5);
      g[k ? "lineTo" : "moveTo"](x + Math.cos(a) * d, y + Math.sin(a) * d);
    }
    g.fill();
  }
}
function bands(g: G, w: number, h: number, rnd: Rnd) {
  clouds(g, w, h, rnd, "246, 238, 222", 9, 0.16);
  clouds(g, w, h, rnd, "168, 146, 116", 7, 0.1);
  for (let i = 0; i < 12; i++) {
    const y = rnd() * h;
    g.fillStyle = rnd() < 0.5 ? `rgba(150, 118, 80, ${0.015 + rnd() * 0.03})` : `rgba(255, 246, 228, ${0.03 + rnd() * 0.06})`;
    g.fillRect(0, y, w, 2 + rnd() * h * 0.16);
  }
  // The little holes travertine is known for, in lines along its bands.
  for (let i = 0; i < 26; i++) {
    g.fillStyle = `rgba(118, 92, 62, ${0.18 + rnd() * 0.25})`;
    g.beginPath();
    g.ellipse(rnd() * w, rnd() * h, 1 + rnd() * 2.2, 0.6 + rnd() * 1.1, 0, 0, Math.PI * 2);
    g.fill();
  }
}

const zellige: Omit<Look, "colour"> = { grout: "#cfc6b6", vary: 0.13, glaze: 0.07, gap: 1.4 };
const TERRAZZO = ["#b98a6c", "#8d8f8c", "#5f625f", "#c9b79a", "#f4f0e8", "#a4735a"];

const MAKE: Record<WallTile, { roughness: number; bump: number; draw: () => ReturnType<typeof laid> }> = {
  white_square: { roughness: 0.16, bump: 0.6, draw: () => laid(0.6, 0.6, { colour: TILE_SHADE.white_square, grout: "#b5b0a6", vary: 0.02, glaze: 0.01 }, 13, grid(0.15, 0.15, 4, 4)) },
  white_metro: { roughness: 0.14, bump: 0.8, draw: () => laid(0.6, 0.6, { colour: TILE_SHADE.white_metro, grout: "#b9b4aa", vary: 0.018, glaze: 0.014 }, 17, grid(0.2, 0.075, 3, 8, true)) },
  black_metro: { roughness: 0.16, bump: 0.8, draw: () => laid(0.6, 0.6, { colour: TILE_SHADE.black_metro, grout: "#6c6a66", vary: 0.14, glaze: 0.05 }, 19, grid(0.2, 0.075, 3, 8, true)) },
  green_zellige: { roughness: 0.14, bump: 1.4, draw: () => laid(1, 1, { ...zellige, colour: TILE_SHADE.green_zellige }, 23, grid(0.1, 0.1, 10, 10)) },
  blue_zellige: { roughness: 0.14, bump: 1.4, draw: () => laid(1, 1, { ...zellige, colour: TILE_SHADE.blue_zellige }, 29, grid(0.1, 0.1, 10, 10)) },
  cream_zellige: { roughness: 0.16, bump: 1.4, draw: () => laid(1, 1, { ...zellige, colour: TILE_SHADE.cream_zellige, vary: 0.06, glaze: 0.035 }, 31, grid(0.1, 0.1, 10, 10)) },
  pink_zellige: { roughness: 0.16, bump: 1.4, draw: () => laid(1, 1, { ...zellige, colour: TILE_SHADE.pink_zellige, vary: 0.09, glaze: 0.05 }, 37, grid(0.1, 0.1, 10, 10)) },
  hexagon: {
    roughness: 0.2,
    bump: 0.8,
    draw: () =>
      laid(0.5, 0.6928 / 2, { colour: TILE_SHADE.hexagon, grout: "#a7a197", vary: 0.02, gap: 2.4 }, 41, (put) => {
        const [w, rise] = [0.1, 0.0866];
        const side = w / Math.sqrt(3);
        for (let r = 0; r < 4; r++) for (let c = 0; c < 5; c++) {
          const [x, y] = [(c + (r % 2) / 2) * w, r * rise];
          put([0, 1, 2, 3, 4, 5].map((k) => [x + side * Math.sin((k * Math.PI) / 3), y + side * Math.cos((k * Math.PI) / 3)]));
        }
      }),
  },
  herringbone: {
    roughness: 0.2,
    bump: 0.8,
    draw: () =>
      laid(0.48, 0.48, { colour: TILE_SHADE.herringbone, grout: "#b3aa9a", vary: 0.05, glaze: 0.02 }, 43, (put) => {
        const [n, w] = [4, 0.06];
        for (let r = 0; r < 2 * n; r++) {
          put(rectangle(r * w, r * w, n * w, w));
          put(rectangle((r + n) * w, (r - n + 1) * w, w, n * w));
        }
      }),
  },
  mosaic: { roughness: 0.16, bump: 0.7, draw: () => laid(0.5, 0.5, { colour: TILE_SHADE.mosaic, grout: "#d3d6d3", vary: 0.24, glaze: 0.03, gap: 1.6 }, 47, grid(0.025, 0.025, 20, 20)) },
  marble: { roughness: 0.14, bump: 0.3, draw: () => laid(1.2, 1.2, { colour: TILE_SHADE.marble, grout: "#c9c6c1", vary: 0.012, gap: 1, paint: (g, w, h, rnd) => (clouds(g, w, h, rnd, "150, 152, 158", 5, 0.2), veins(g, w, h, rnd, "104, 106, 114", 2)) }, 53, grid(0.6, 0.3, 2, 4)) },
  travertine: { roughness: 0.5, bump: 0.3, draw: () => laid(1.2, 1.2, { colour: TILE_SHADE.travertine, grout: "#a89a84", vary: 0.03, gap: 2, paint: bands }, 59, grid(0.6, 0.4, 2, 3, false)) },
  grey_stone: { roughness: 0.45, bump: 0.3, draw: () => laid(1.2, 1.2, { colour: TILE_SHADE.grey_stone, grout: "#8b8984", vary: 0.02, gap: 1.2, paint: (g, w, h, rnd) => (clouds(g, w, h, rnd, "90, 90, 88", 14, 0.09), clouds(g, w, h, rnd, "215, 213, 206", 12, 0.09)) }, 61, grid(0.6, 0.6, 2, 2)) },
  terrazzo: { roughness: 0.3, bump: 0.3, draw: () => laid(1.2, 1.2, { colour: TILE_SHADE.terrazzo, grout: "#c9c2b5", vary: 0.008, gap: 1, paint: (g, w, h, rnd) => chips(g, w, h, rnd, TERRAZZO, 620, 5) }, 67, grid(0.6, 0.6, 2, 2)) },
};

type Keep = (key: string, make: () => THREE.Texture | null) => THREE.Texture | null;

/** How a tile looks, its pictures kept by the scene's cache. */
export function tileSurface(tile: WallTile, keep: Keep): Surface {
  const { roughness, bump, draw } = MAKE[tile];
  let drawn: ReturnType<typeof laid> | undefined;
  const pictures = () => (drawn === undefined ? (drawn = draw()) : drawn);
  return { map: keep(`tile/${tile}`, () => pictures()?.map ?? null), bumpMap: keep(`tile/${tile}/relief`, () => pictures()?.bump ?? null), bumpScale: bump, roughness };
}

/** One unbroken slab, which has to join up with itself: what runs off an edge comes back on the other side. */
function slab(size: number, colour: string, seed: number, paint: (g: G, w: number, h: number, rnd: Rnd) => void): THREE.Texture | null {
  const px = Math.round(size * 600);
  const made = canvasOf(px, px);
  if (!made) return null;
  const [canvas, g] = made;
  g.fillStyle = colour;
  g.fillRect(0, 0, px, px);
  for (const ox of [-px, 0, px]) for (const oy of [-px, 0, px]) {
    g.save();
    g.translate(ox, oy);
    paint(g, px, px, random(seed));
    g.restore();
  }
  return textureOf(canvas, size, size);
}

/** The picture on a worktop; null for plain steel, and for oak, which takes the scene's own wood. */
export function worktopPicture(top: WorktopMaterial): THREE.Texture | null {
  switch (top) {
    case "marble":
      return slab(1.6, "#ebe9e6", 71, (g, w, h, rnd) => veins(g, w, h, rnd, "98, 100, 110", 9));
    case "white_stone":
      return slab(0.8, "#efede8", 73, (g, w, h, rnd) => chips(g, w, h, rnd, ["#dedbd3", "#d2cec5", "#f8f7f3"], 900, 1.5));
    case "grey_stone":
      return slab(0.8, "#918d86", 79, (g, w, h, rnd) => chips(g, w, h, rnd, ["#77736c", "#a9a59d", "#615e59", "#c0bcb4"], 1800, 1.9));
    case "black_stone":
      return slab(0.8, "#29292b", 83, (g, w, h, rnd) => chips(g, w, h, rnd, ["#3c3c40", "#56565b", "#1c1c1e", "#8b8b90"], 1300, 1.4));
    default:
      return null;
  }
}

