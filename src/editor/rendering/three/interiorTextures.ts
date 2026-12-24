import * as THREE from "three";
import { finishTile, type FinishId, type FinishPart } from "../scene/finishes";
import { finishCanvas, tilePixels } from "../scene/paintFinish";

/**
 * Close-up surfaces for inside rooms, drawn on canvases at true scale: wood
 * with grain, glazed tiles with grout, prints for the picture frames. The
 * floors start from the same tiles as the plan and gain the grain, wear and
 * joints you'd see from standing height.
 */

function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvasOf(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext("2d");
  return g ? [canvas, g] : null;
}

function textureOf(canvas: HTMLCanvasElement, width: number, height: number, colour = true): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  if (colour) texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  texture.repeat.set(1 / width, 1 / height);
  return texture;
}

/** Grain along x over a plank `w` × `h` px at the origin: a shift in tone, long fibres, and a cathedral arch or a knot now and then. */
function grain(g: CanvasRenderingContext2D, w: number, h: number, rnd: () => number, strength = 1) {
  const tone = rnd();
  g.fillStyle = tone < 0.5 ? `rgba(84, 48, 18, ${0.17 * strength * (0.5 - tone) * 2})` : `rgba(255, 236, 205, ${0.16 * strength * (tone - 0.5) * 2})`;
  g.fillRect(0, 0, w, h);
  const fibres = Math.round(h * 0.75);
  for (let i = 0; i < fibres; i++) {
    const y = rnd() * h;
    const x = rnd() * w * 0.8 - w * 0.2;
    const len = w * (0.25 + rnd() * 0.8);
    const sway = (rnd() - 0.5) * h * 0.08;
    g.strokeStyle = rnd() < 0.72 ? `rgba(98, 60, 26, ${(0.05 + rnd() * 0.13) * strength})` : `rgba(255, 240, 214, ${(0.05 + rnd() * 0.1) * strength})`;
    g.lineWidth = 0.5 + rnd() * 1.1;
    g.beginPath();
    g.moveTo(x, y);
    g.bezierCurveTo(x + len * 0.3, y + sway, x + len * 0.7, y - sway, x + len, y + sway * 0.5);
    g.stroke();
  }
  if (rnd() < 0.55) {
    // The arched figure of a board sawn through the heart.
    const cx = w * (0.15 + rnd() * 0.7);
    const cy = h * (0.35 + rnd() * 0.3);
    for (let k = 1; k < 6; k++) {
      g.strokeStyle = `rgba(92, 54, 22, ${0.13 * strength})`;
      g.lineWidth = 0.9;
      g.beginPath();
      g.ellipse(cx, cy, w * 0.07 * k, h * 0.075 * k, 0, 0, Math.PI * 2);
      g.stroke();
    }
  }
}

/** The px frame of a plank: its corner, its length and width, and whether it's laid up the tile. */
function plankOf(part: FinishPart, sx: number, sy: number) {
  const xs = part.ring!.map((p) => p.x * sx);
  const ys = part.ring!.map((p) => p.y * sy);
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

const WOODS = new Set<FinishId>(["herringbone", "boards", "vinyl"]);
/** How glossy each floor is, and how much it's deepened from the plan's pale version. */
const FLOOR: Record<FinishId, { roughness: number; tint: string }> = {
  herringbone: { roughness: 0.42, tint: "#dcc6a8" },
  boards: { roughness: 0.46, tint: "#dcc8ad" },
  vinyl: { roughness: 0.38, tint: "#ddd2c1" },
  tile: { roughness: 0.22, tint: "#dcdad4" },
  stone: { roughness: 0.4, tint: "#d3cbbf" },
  carpet: { roughness: 1, tint: "#cfc8bc" },
  concrete: { roughness: 0.5, tint: "#c6c3bd" },
};

export interface FloorSurface {
  map: THREE.Texture;
  bump: THREE.Texture | null;
  roughness: number;
  tint: string;
}

/** A room floor: the plan's pattern at true scale, with the material's own figure drawn into it, and its joints as relief. */
export function makeFloor(finish: FinishId, detail: boolean): FloorSurface | null {
  const tile = finishTile(finish);
  const density = finish === "carpet" ? 900 : 560;
  const canvas = finishCanvas(tile, density);
  const g = canvas?.getContext("2d");
  if (!canvas || !g) return null;
  const px = tilePixels(tile, density);
  const [sx, sy] = [px.width / tile.width, px.height / tile.height];
  const relief = detail ? canvasOf(px.width, px.height) : null;
  if (relief) {
    relief[1].fillStyle = finish === "tile" ? "#303030" : "#ffffff";
    relief[1].fillRect(0, 0, px.width, px.height);
  }
  if (finish === "carpet" || finish === "concrete") {
    // A pile, or a trowelled cloudiness.
    const rnd = random(77);
    const n = finish === "carpet" ? 26000 : 1500;
    for (let i = 0; i < n; i++) {
      const [x, y] = [rnd() * px.width, rnd() * px.height];
      const dark = rnd() < 0.5;
      const s = finish === "carpet" ? 1.4 + rnd() * 1.6 : 1 + rnd() * 1.5;
      g.fillStyle = dark ? `rgba(70, 60, 45, ${0.05 + rnd() * 0.12})` : `rgba(255, 252, 244, ${0.06 + rnd() * 0.14})`;
      g.fillRect(x, y, s, s);
      if (relief && finish === "carpet") {
        relief[1].fillStyle = dark ? "rgba(0, 0, 0, 0.25)" : "rgba(255, 255, 255, 0.25)";
        relief[1].fillRect(x, y, s, s);
      }
    }
  } else {
    for (const part of tile.parts) {
      if (!part.ring) continue;
      const { x, y, w, h } = plankOf(part, sx, sy);
      const upright = h > w;
      // A plank carried on past an edge is drawn twice: the same figure both times.
      const mod = (a: number, b: number) => Math.round(((a % b) + b) % b);
      const rnd = random(mod(x, px.width) * 4099 + mod(y, px.height) * 7 + (upright ? 3 : 0));
      g.save();
      g.beginPath();
      g.rect(x + 0.5, y + 0.5, w - 1, h - 1);
      g.clip();
      g.translate(x, y);
      if (WOODS.has(finish)) {
        if (upright) {
          g.translate(w, 0);
          g.rotate(Math.PI / 2);
        }
        grain(g, Math.max(w, h), Math.min(w, h), rnd, finish === "vinyl" ? 0.7 : 1);
      } else {
        // Stone and porcelain: soft veining, stronger in stone.
        const k = finish === "stone" ? 1 : 0.35;
        for (let i = 0; i < 26; i++) {
          const [cx, cy, r] = [rnd() * w, rnd() * h, (0.05 + rnd() * 0.22) * Math.max(w, h)];
          const spot = g.createRadialGradient(cx, cy, 0, cx, cy, r);
          spot.addColorStop(0, rnd() < 0.5 ? `rgba(120, 104, 82, ${0.13 * k})` : `rgba(255, 252, 246, ${0.2 * k})`);
          spot.addColorStop(1, "rgba(0, 0, 0, 0)");
          g.fillStyle = spot;
          g.fillRect(0, 0, w, h);
        }
      }
      g.restore();
      // The bevel between pieces: a dark line with the pieces standing over it.
      g.strokeStyle = finish === "tile" ? "rgba(120, 114, 104, 0.35)" : finish === "stone" ? "rgba(96, 84, 66, 0.4)" : "rgba(70, 40, 16, 0.5)";
      g.lineWidth = finish === "stone" ? 2.5 : 1.2;
      g.strokeRect(x, y, w, h);
      if (relief) {
        if (finish === "tile") {
          relief[1].fillStyle = "#ffffff";
          relief[1].fillRect(x + 1, y + 1, w - 2, h - 2);
        } else {
          relief[1].strokeStyle = "#000000";
          relief[1].lineWidth = finish === "stone" ? 4 : 2;
          relief[1].strokeRect(x, y, w, h);
        }
      }
    }
  }
  return { map: textureOf(canvas, tile.width, tile.height), bump: relief ? textureOf(relief[0], tile.width, tile.height, false) : null, ...FLOOR[finish] };
}

/** Wood for furniture, near white so each style's wood colour tints it; the grain runs along u. */
export function woodTexture(): THREE.Texture | null {
  const made = canvasOf(1024, 256);
  if (!made) return null;
  const [canvas, g] = made;
  g.fillStyle = "#efe8dd";
  g.fillRect(0, 0, 1024, 256);
  const rnd = random(31);
  for (let i = 0; i < 520; i++) {
    const y = rnd() * 256;
    const x = rnd() * 1024;
    const len = 160 + rnd() * 700;
    g.strokeStyle = rnd() < 0.7 ? `rgba(86, 52, 24, ${0.05 + rnd() * 0.14})` : `rgba(255, 250, 240, ${0.1 + rnd() * 0.2})`;
    g.lineWidth = 0.6 + rnd() * 1.6;
    // Twice, a tile apart, so the grain runs on over the seam.
    for (const shift of [0, -1024]) {
      g.beginPath();
      g.moveTo(x + shift, y);
      g.lineTo(x + shift + len, y);
      g.stroke();
    }
  }
  return textureOf(canvas, 1, 0.25);
}

/** Glazed white tiles `w` × `h` m, with grout, each a touch different; in running bond when `brick`. */
export function tileTexture(w: number, h: number, brick = false): THREE.Texture | null {
  const [cols, rows] = [4, brick ? 8 : 4];
  const density = 800;
  const [tw, th] = [Math.round(w * density), Math.round(h * density)];
  const made = canvasOf(cols * tw, rows * th);
  if (!made) return null;
  const [canvas, g] = made;
  g.fillStyle = "#a8a297";
  g.fillRect(0, 0, canvas.width, canvas.height);
  const rnd = random(13);
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const v = 222 + Math.floor(rnd() * 16);
      const x = c * tw + (brick && r % 2 ? tw / 2 : 0);
      const y = r * th;
      for (const shift of [0, -canvas.width]) {
        const shade = g.createLinearGradient(x + shift, y, x + shift, y + th);
        shade.addColorStop(0, `rgb(${v}, ${v - 1}, ${v - 5})`);
        shade.addColorStop(1, `rgb(${v - 5}, ${v - 6}, ${v - 10})`);
        g.fillStyle = shade;
        g.fillRect(x + shift + 1.2, y + 1.2, tw - 2.4, th - 2.4);
      }
    }
  return textureOf(canvas, cols * w, rows * h);
}

const PRINTS: string[][] = [
  ["#efe7da", "#c98f6b", "#5d6d63", "#d9b98a"],
  ["#eee9df", "#3f5566", "#a9b9bd", "#d8b48a"],
  ["#f0e9dc", "#8a9a7d", "#c7a27a", "#4d4a43"],
  ["#ece6db", "#b5654a", "#e0bd8f", "#6d7f86"],
];

/** An abstract print: hills, a sun, and a few soft shapes. */
export function artTexture(n: number): THREE.Texture | null {
  const made = canvasOf(384, 384);
  if (!made) return null;
  const [canvas, g] = made;
  const [paper, a, b, c] = PRINTS[n % PRINTS.length];
  const rnd = random(100 + n);
  g.fillStyle = paper;
  g.fillRect(0, 0, 384, 384);
  g.fillStyle = c;
  g.beginPath();
  g.arc(110 + rnd() * 160, 110 + rnd() * 30, 46 + rnd() * 22, 0, Math.PI * 2);
  g.fill();
  [b, a, c].forEach((colour, k) => {
    const y = 190 + k * 58;
    g.globalAlpha = 0.88;
    g.fillStyle = colour;
    g.beginPath();
    g.moveTo(0, y + rnd() * 40);
    g.bezierCurveTo(100, y - 60 * rnd(), 210, y + 70 * rnd(), 384, y - 30 + rnd() * 50);
    g.lineTo(384, 384);
    g.lineTo(0, 384);
    g.fill();
  });
  g.globalAlpha = 1;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
