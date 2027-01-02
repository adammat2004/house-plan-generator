import * as THREE from "three";

/**
 * Procedural surface textures for the outside of the house: a colour map and
 * a normal map for each facing and roof finish, drawn once on a canvas at
 * real-world scale (a brick is 215 × 65 mm with 10 mm joints, a slate course
 * shows 250 mm). Each tile repeats seamlessly; `size` is the tile's width and
 * height in metres, so the mesh's UVs in metres ÷ size lay it at true scale.
 * No downloads: everything is drawn here, so it works offline and in tests.
 */

export type SurfaceId = "brick" | "painted_brick" | "stone" | "timber" | "weatherboard" | "logs" | "ashlar" | "thatch" | "render" | "slate" | "clay_tile" | "shingle" | "zinc" | "membrane" | "lawn" | "asphalt" | "gravel" | "concrete";

export interface Surface {
  map: THREE.Texture;
  /** Absent when made without relief. */
  normalMap?: THREE.Texture;
  /** Tile size, m: [along, up]. */
  size: [number, number];
  /** How strongly the normal map shows. */
  normalScale: number;
  roughness: number;
  metalness?: number;
}

/** Pixels per metre the tiles are drawn at. */
const DENSITY = 800;

/** A small fixed pseudo-random sequence (mulberry32), so every tile is drawn the same every time. */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A colour image and a height field (0 low, 1 high) of the same size, painted together. */
class Tile {
  readonly color: Float32Array;
  readonly height: Float32Array;
  constructor(
    readonly w: number,
    readonly h: number,
  ) {
    this.color = new Float32Array(w * h * 3);
    this.height = new Float32Array(w * h);
  }

  /** Fills a rectangle (in pixels, wrapping round the edges) with `paint(x, y, u, v)` for u, v ∈ [0, 1] across it. */
  rect(x0: number, y0: number, rw: number, rh: number, paint: (i: number, u: number, v: number) => void) {
    const xs = Math.round(x0);
    const ys = Math.round(y0);
    const ws = Math.max(1, Math.round(rw));
    const hs = Math.max(1, Math.round(rh));
    for (let dy = 0; dy < hs; dy++) {
      const y = (((ys + dy) % this.h) + this.h) % this.h;
      for (let dx = 0; dx < ws; dx++) {
        const x = (((xs + dx) % this.w) + this.w) % this.w;
        paint(y * this.w + x, (dx + 0.5) / ws, (dy + 0.5) / hs);
      }
    }
  }

  set(i: number, rgb: readonly number[], height: number) {
    this.color[i * 3] = rgb[0];
    this.color[i * 3 + 1] = rgb[1];
    this.color[i * 3 + 2] = rgb[2];
    this.height[i] = height;
  }

  fill(rgb: readonly number[], height: number) {
    for (let i = 0; i < this.w * this.h; i++) this.set(i, rgb, height);
  }

  /** Fine grain over everything: each pixel a little lighter or darker, and a touch rougher. */
  grain(amount: number, bump: number, seed: number) {
    const rnd = random(seed);
    for (let i = 0; i < this.w * this.h; i++) {
      const n = rnd() - 0.5;
      for (let c = 0; c < 3; c++) this.color[i * 3 + c] *= 1 + n * amount;
      this.height[i] += n * bump;
    }
  }

  /** Soft blotches (weathering), tiled so they wrap: a smooth value noise at `cell` px. */
  blotches(cell: number, amount: number, seed: number, bump = 0) {
    const cx = Math.max(1, Math.round(this.w / cell));
    const cy = Math.max(1, Math.round(this.h / cell));
    const rnd = random(seed);
    const grid = Array.from({ length: cx * cy }, () => rnd() - 0.5);
    const at = (gx: number, gy: number) => grid[(((gy % cy) + cy) % cy) * cx + (((gx % cx) + cx) % cx)];
    const smooth = (t: number) => t * t * (3 - 2 * t);
    for (let y = 0; y < this.h; y++) {
      const fy = (y / this.h) * cy;
      const gy = Math.floor(fy);
      const ty = smooth(fy - gy);
      for (let x = 0; x < this.w; x++) {
        const fx = (x / this.w) * cx;
        const gx = Math.floor(fx);
        const tx = smooth(fx - gx);
        const top = at(gx, gy) * (1 - tx) + at(gx + 1, gy) * tx;
        const bottom = at(gx, gy + 1) * (1 - tx) + at(gx + 1, gy + 1) * tx;
        const n = top * (1 - ty) + bottom * ty;
        const i = y * this.w + x;
        for (let c = 0; c < 3; c++) this.color[i * 3 + c] *= 1 + n * amount;
        this.height[i] += n * bump;
      }
    }
  }

  colourCanvas(): HTMLCanvasElement | null {
    return this.canvas((i, out) => {
      for (let c = 0; c < 3; c++) out[c] = Math.round(Math.min(1, Math.max(0, this.color[i * 3 + c])) * 255);
    });
  }

  /** The height field as a tangent-space normal map; `depth` is how far 1 of height stands out, in pixels. */
  normalCanvas(depth: number): HTMLCanvasElement | null {
    const { w, h } = this;
    const hgt = (x: number, y: number) => this.height[(((y % h) + h) % h) * w + (((x % w) + w) % w)];
    return this.canvas((i, out) => {
      const x = i % w;
      const y = (i - x) / w;
      // Image rows run down while v runs up, hence the sign on dy.
      const dx = (hgt(x + 1, y) - hgt(x - 1, y)) * depth * 0.5;
      const dy = (hgt(x, y - 1) - hgt(x, y + 1)) * depth * 0.5;
      const len = Math.hypot(dx, dy, 1);
      out[0] = Math.round(((-dx / len) * 0.5 + 0.5) * 255);
      out[1] = Math.round(((-dy / len) * 0.5 + 0.5) * 255);
      out[2] = Math.round(((1 / len) * 0.5 + 0.5) * 255);
    });
  }

  private canvas(pixel: (i: number, out: number[]) => void): HTMLCanvasElement | null {
    if (typeof document === "undefined") return null;
    const canvas = document.createElement("canvas");
    canvas.width = this.w;
    canvas.height = this.h;
    const g = canvas.getContext("2d");
    if (!g) return null;
    const image = g.createImageData(this.w, this.h);
    const out = [0, 0, 0];
    for (let i = 0; i < this.w * this.h; i++) {
      pixel(i, out);
      image.data[i * 4] = out[0];
      image.data[i * 4 + 1] = out[1];
      image.data[i * 4 + 2] = out[2];
      image.data[i * 4 + 3] = 255;
    }
    g.putImageData(image, 0, 0);
    return canvas;
  }
}

const hex = (h: string): [number, number, number] => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255];
const shade = (rgb: readonly number[], k: number) => rgb.map((c) => c * k);
const mix = (a: readonly number[], b: readonly number[], t: number) => a.map((c, i) => c * (1 - t) + b[i] * t);
/** A bevelled block's height: 1 in the middle, easing down to 0 over `edge` of the way to each side. */
const bevel = (u: number, v: number, eu: number, ev: number) => Math.min(1, Math.min(u, 1 - u) / eu, Math.min(v, 1 - v) / ev);

/** Bricks in stretcher bond, every course half a brick on from the last. */
function brickwork(painted: boolean): Tile {
  const brick = 0.215;
  const course = 0.075;
  const joint = 0.01;
  // Enough of them that no odd one is seen to come round again and again.
  const across = 8;
  const courses = 20;
  const px = (m: number) => m * DENSITY * 0.8;
  const tile = new Tile(Math.round(px((brick + joint) * across)), Math.round(px(course * courses)));
  const sx = tile.w / ((brick + joint) * across);
  const sy = tile.h / (course * courses);
  const mortar = painted ? hex("#d9d6cf") : hex("#b8b0a2");
  tile.fill(mortar, 0.15);
  const rnd = random(painted ? 41 : 7);
  const reds = ["#965846", "#9b604d", "#8d5243", "#a26b57", "#925b4c", "#844d40", "#9d6653"].map(hex);
  for (let r = 0; r < courses; r++) {
    for (let c = -1; c < across; c++) {
      const x = (c * (brick + joint) + (r % 2 ? (brick + joint) / 2 : 0)) * sx;
      const y = (r * course + joint / 2) * sy;
      const base = painted ? shade([0.97, 0.96, 0.94], 0.96 + rnd() * 0.06) : shade(reds[Math.floor(rnd() * reds.length)], 0.94 + rnd() * 0.12);
      // Now and then a darker, harder-fired brick.
      const burnt = !painted && rnd() < 0.05;
      const tilt = rnd() - 0.5;
      const pit = random(Math.floor(rnd() * 1e9));
      tile.rect(x, y, brick * sx, (course - joint) * sy, (i, u, v) => {
        const edge = bevel(u, v, 0.04, 0.12);
        let col = burnt ? shade(base, 0.8) : base;
        // Darker towards the ends, as fired bricks are, and a slight wash across.
        col = shade(col, 1 - (1 - edge) * 0.18 + tilt * (u - 0.5) * 0.1);
        const speck = pit();
        if (speck > 0.985) col = shade(col, painted ? 0.9 : 0.65);
        tile.set(i, col, 0.55 + edge * 0.45 - (speck > 0.985 ? 0.25 : 0));
      });
    }
  }
  tile.grain(painted ? 0.04 : 0.08, 0.06, 3);
  tile.blotches(180, painted ? 0.04 : 0.1, 5);
  return tile;
}

/** Rubble stone: rough stones of every size and shape, wider than tall, fitted together with mortar between. */
function stonework(): Tile {
  const metres = 2.4;
  const tile = new Tile(1280, 1280);
  tile.fill(hex("#a39b8b"), 0.12);
  const rnd = random(19);
  const tones = ["#a89e8a", "#a19884", "#b0a58e", "#999184", "#ab9d82", "#a29a8c", "#b3aa97", "#9d917b"].map(hex);
  // A stone round each point of a jittered grid, courses staggered; each pixel belongs to its nearest.
  const [across, courses] = [8, 14];
  const stones = Array.from({ length: across * courses }, () => ({
    dx: (rnd() - 0.5) * 0.8,
    dy: (rnd() - 0.5) * 0.62,
    grow: (rnd() - 0.5) * 0.16,
    tone: shade(tones[Math.floor(rnd() * tones.length)], 0.88 + rnd() * 0.22),
    lean: [rnd() - 0.5, rnd() - 0.5],
    stand: rnd(),
  }));
  const [cw, ch] = [tile.w / across, tile.h / courses];
  const metre = tile.w / metres;
  // Rough edges and faces: noise that wraps round the tile.
  const rough = [38, 13, 5].map((cell, k) => {
    const n = new Tile(tile.w, tile.h);
    n.fill([1, 1, 1], 0);
    n.blotches(cell, 0, 61 + k, 1);
    return n.height;
  });
  for (let y = 0; y < tile.h; y++) {
    const row = Math.floor(y / ch);
    for (let x = 0; x < tile.w; x++) {
      const i = y * tile.w + x;
      const [px, py] = [x + rough[0][i] * 26 + rough[1][i] * 9, y + rough[0][(i + 7919) % rough[0].length] * 16 + rough[1][(i + 4801) % rough[1].length] * 7];
      let [near, next] = [Infinity, Infinity];
      let stone = stones[0];
      let [ox, oy] = [0, 0];
      for (let r = row - 2; r <= row + 2; r++) {
        const rr = (r + courses) % courses;
        const stagger = rr % 2 ? 0.5 : 0;
        const column = Math.floor(x / cw - stagger);
        for (let c = column - 1; c <= column + 1; c++) {
          const s = stones[rr * across + ((c + across) % across)];
          const [ex, ey] = [(px - (c + 0.5 + stagger + s.dx) * cw) / cw, (py - (r + 0.5 + s.dy) * ch) / ch];
          // Between a circle and a square, so stones have flat beds and corners.
          const d = Math.sqrt(Math.sqrt(ex ** 4 + ey ** 4)) - s.grow;
          if (d < near) {
            next = near;
            near = d;
            stone = s;
            [ox, oy] = [ex, ey];
          } else if (d < next) next = d;
        }
      }
      const gap = (next - near) * ch * 0.8 - 0.009 * metre;
      if (gap <= 0) {
        tile.set(i, shade([0.62, 0.59, 0.53], 0.86 + rough[2][i] * 0.2 + Math.max(-0.12, gap * 0.02)), 0.16 + rough[2][i] * 0.1);
        continue;
      }
      const edge = Math.min(1, gap / 11);
      const face = rough[1][i] * 0.55 + rough[2][i] * 0.45;
      const tint = 0.82 + edge * 0.18 + face * 0.34 + rough[0][i] * 0.16;
      tile.set(i, shade(stone.tone, tint), 0.3 + Math.sqrt(edge) * (0.36 + stone.stand * 0.14) + face * 0.3 + (stone.lean[0] * ox + stone.lean[1] * oy) * 0.22);
    }
  }
  tile.grain(0.1, 0.08, 23);
  tile.blotches(320, 0.1, 29);
  return tile;
}

/** Upright boards with a shadow gap, and grain running up them. */
function boarding(): Tile {
  const board = 0.15;
  const boards = 8;
  const tile = new Tile(Math.round(board * boards * DENSITY * 0.75), Math.round(2.4 * DENSITY * 0.35));
  const sx = tile.w / (board * boards);
  const rnd = random(31);
  const tones = ["#8f7355", "#7d634a", "#9a7f61", "#86705a"].map(hex);
  for (let b = 0; b < boards; b++) {
    const base = tones[b % tones.length];
    const phase = rnd() * 50;
    const freq = 30 + rnd() * 30;
    tile.rect(b * board * sx, 0, board * sx, tile.h, (i, u, v) => {
      // A groove at each board's edge, then grain: thin streaks that wander a little.
      const groove = u < 0.03 ? 0 : u > 0.985 ? 0.4 : 1;
      const streak = Math.sin((u * 6 + Math.sin(v * 9 + phase) * 0.35) * freq) * 0.5 + 0.5;
      const col = shade(base, groove ? 0.92 + streak * 0.12 : 0.45);
      tile.set(i, col, groove ? 0.8 + streak * 0.05 : 0);
    });
  }
  tile.grain(0.05, 0.02, 37);
  tile.blotches(140, 0.06, 41);
  return tile;
}

/** Lapped weatherboards: near white so the wall colour tints them, each board's foot standing proud with a shadow under it. */
function weatherboards(): Tile {
  const board = 0.15;
  const rows = 8;
  const tile = new Tile(Math.round(1.2 * DENSITY * 0.5), Math.round(board * rows * DENSITY * 0.5));
  const sy = tile.h / (board * rows);
  for (let r = 0; r < rows; r++) {
    tile.rect(0, r * board * sy, tile.w, board * sy, (i, u, v) => {
      // v runs down the board: thin at the top, thickest at its foot, then the shadow line under the lap.
      const lap = v > 0.93;
      tile.set(i, lap ? [0.72, 0.71, 0.69] : shade([0.97, 0.96, 0.94], 0.94 + v * 0.06), lap ? 0 : 0.2 + v * 0.8);
    });
  }
  tile.grain(0.03, 0.02, 103);
  tile.blotches(160, 0.03, 107);
  return tile;
}

/** Whole logs laid one on another: round faces, knots and long cracks, with pale chinking between. */
function logs(): Tile {
  const log = 0.24;
  const rows = 6;
  const tile = new Tile(Math.round(2.4 * DENSITY * 0.4), Math.round(log * rows * DENSITY * 0.4));
  const sy = tile.h / (log * rows);
  const rnd = random(307);
  const tones = ["#a5763f", "#9a6c39", "#b08046", "#93663a", "#a87b48"].map(hex);
  const chink = hex("#cdbf9f");
  for (let r = 0; r < rows; r++) {
    const base = shade(tones[r % tones.length], 0.9 + rnd() * 0.16);
    const phase = rnd() * 6.28;
    tile.rect(0, r * log * sy, tile.w, log * sy, (i, u, v) => {
      const gap = v < 0.05 || v > 0.95;
      const round = Math.sin(Math.min(1, Math.max(0, (v - 0.05) / 0.9)) * Math.PI);
      // Whole turns across the tile, so the grain meets itself at the seam.
      const grain = Math.sin(v * 46 + Math.sin(u * Math.PI * 4 + phase) * 1.6 + Math.sin(u * Math.PI * 10 + phase * 2) * 0.5) * 0.5 + 0.5;
      tile.set(i, gap ? shade(chink, 0.7) : shade(base, 0.52 + Math.sqrt(round) * 0.44 + grain * 0.07), gap ? 0 : Math.sqrt(round) * 0.94 + grain * 0.03);
    });
    for (let k = 0; k < 3; k++) {
      const [x, y, size] = [rnd() * tile.w, (r + 0.3 + rnd() * 0.4) * log * sy, 5 + rnd() * 6];
      tile.rect(x, y, size * 1.5, size, (i, u, v) => {
        if (Math.hypot(u - 0.5, v - 0.5) < 0.5) tile.set(i, shade(base, 0.5), tile.height[i]);
      });
    }
  }
  tile.grain(0.06, 0.02, 311);
  tile.blotches(170, 0.1, 313);
  return tile;
}

/** Large, smooth blocks of pale limestone in even courses, with fine joints. */
function ashlar(): Tile {
  const [long, course] = [0.8, 0.4];
  const tile = new Tile(Math.round(long * 3 * DENSITY * 0.4), Math.round(course * 4 * DENSITY * 0.4));
  const s = tile.w / (long * 3);
  tile.fill(hex("#b3a78c"), 0);
  const rnd = random(211);
  for (let r = 0; r < 4; r++) {
    for (let c = -1; c < 3; c++) {
      const base = mix(hex("#ddd1b8"), hex("#cbbd9f"), rnd() * 0.8);
      tile.rect((c * long + (r % 2 ? long / 2 : 0)) * s + 1.5, r * course * s + 1.5, long * s - 3, course * s - 3, (i, u, v) => tile.set(i, base, 0.35 + bevel(u, v, 0.03, 0.06) * 0.65));
    }
  }
  tile.grain(0.05, 0.05, 223);
  tile.blotches(90, 0.05, 227, 0.05);
  return tile;
}

/** Thatch: straw laid down the slope in thick overlapping coats. */
function thatch(): Tile {
  const tile = new Tile(Math.round(1.2 * DENSITY * 0.5), Math.round(1.2 * DENSITY * 0.5));
  tile.fill(hex("#7d6843"), 0.2);
  const rnd = random(233);
  const tones = ["#a98f60", "#96804f", "#bba071", "#87734a", "#a08654"].map(hex);
  for (let k = 0; k < 5200; k++) {
    const base = shade(tones[Math.floor(rnd() * tones.length)], 0.85 + rnd() * 0.3);
    const [x, y, long] = [rnd() * tile.w, rnd() * tile.h, 22 + rnd() * 46];
    const height = 0.3 + rnd() * 0.7;
    tile.rect(x, y, 1.6 + rnd() * 1.4, long, (i, u, v) => tile.set(i, shade(base, 0.86 + v * 0.2), height * (0.6 + 0.4 * v)));
  }
  tile.blotches(110, 0.14, 239);
  return tile;
}

/** A smooth render: near white, so the wall colour tints it, with a faint float-finish texture. */
function rendering(): Tile {
  const tile = new Tile(Math.round(1.6 * DENSITY * 0.4), Math.round(1.6 * DENSITY * 0.4));
  tile.fill([0.97, 0.97, 0.97], 0.5);
  tile.grain(0.035, 0.35, 43);
  tile.blotches(60, 0.02, 47, 0.2);
  tile.blotches(220, 0.03, 53);
  return tile;
}

/** Slates laid in courses, each lapping the one below, joints staggered. */
function slates(): Tile {
  const width = 0.3;
  const course = 0.25;
  const tile = new Tile(Math.round(width * 4 * DENSITY * 0.6), Math.round(course * 4 * DENSITY * 0.6));
  const s = tile.w / (width * 4);
  tile.fill(hex("#2f3337"), 0);
  const rnd = random(59);
  for (let r = 0; r < 4; r++) {
    for (let c = -1; c < 4; c++) {
      const x = (c * width + (r % 2 ? width / 2 : 0) + (rnd() - 0.5) * 0.01) * s;
      const y = r * course * s;
      const base = shade(hex("#4a5157"), 0.93 + rnd() * 0.12);
      const tint = rnd() < 0.25 ? mix(base, hex("#4f4a52"), 0.3) : base;
      tile.rect(x + 1, y, width * s - 2, course * s, (i, u, v) => {
        // The image's top is up the roof: the slate's lower edge (v near 1) stands proud of the next one up.
        const lift = 0.3 + v * 0.6;
        const edge = Math.min(1, Math.min(u, 1 - u) / 0.02);
        tile.set(i, shade(tint, 0.9 + v * 0.12), lift * edge);
      });
    }
  }
  tile.grain(0.06, 0.04, 61);
  tile.blotches(90, 0.04, 67);
  return tile;
}

/** Clay tiles: courses of rounded rolls. */
function clayTiles(): Tile {
  const width = 0.2;
  const course = 0.25;
  const tile = new Tile(Math.round(width * 5 * DENSITY * 0.6), Math.round(course * 4 * DENSITY * 0.6));
  const s = tile.w / (width * 5);
  tile.fill(hex("#4a2c24"), 0);
  const rnd = random(71);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 5; c++) {
      const base = shade(hex("#74493d"), 0.8 + rnd() * 0.28);
      tile.rect(c * width * s, r * course * s, width * s, course * s, (i, u, v) => {
        const roll = Math.sin(u * Math.PI);
        tile.set(i, shade(base, 0.7 + roll * 0.35 + v * 0.08), roll * (0.5 + v * 0.5));
      });
    }
  }
  tile.grain(0.06, 0.03, 73);
  tile.blotches(110, 0.12, 79);
  return tile;
}

/** Asphalt shingles: courses of tabs with slots between them, in mixed dark tones and gritty. */
function shingles(): Tile {
  const tab = 0.33;
  const course = 0.14;
  const tile = new Tile(Math.round(tab * 3 * DENSITY * 0.6), Math.round(course * 6 * DENSITY * 0.6));
  const s = tile.w / (tab * 3);
  tile.fill(hex("#26231f"), 0);
  const rnd = random(109);
  for (let r = 0; r < 6; r++) {
    for (let c = -1; c < 3; c++) {
      const x = (c * tab + (r % 2 ? tab / 2 : 0)) * s;
      const base = shade(hex("#4a4540"), 0.85 + rnd() * 0.3);
      tile.rect(x + 2, r * course * s, tab * s - 4, course * s, (i, u, v) => {
        tile.set(i, shade(base, 0.9 + v * 0.12), 0.3 + v * 0.6);
      });
    }
  }
  tile.grain(0.18, 0.1, 113);
  tile.blotches(80, 0.06, 127);
  return tile;
}

/** Standing-seam zinc: flat trays between upright seams every half metre. */
function zinc(): Tile {
  const tray = 0.5;
  const tile = new Tile(Math.round(tray * 2 * DENSITY * 0.4), Math.round(1 * DENSITY * 0.4));
  const s = tile.w / (tray * 2);
  tile.fill([0.6, 0.63, 0.65], 0.2);
  for (let k = 0; k < 2; k++) {
    tile.rect(k * tray * s, 0, tray * s, tile.h, (i, u) => {
      const seam = u < 0.04 ? 1 : 0;
      tile.set(i, seam ? [0.68, 0.7, 0.72] : [0.58, 0.61, 0.63], seam ? 1 : 0.2);
    });
  }
  tile.grain(0.02, 0.01, 83);
  tile.blotches(90, 0.05, 89);
  return tile;
}

/** A flat roof membrane: dark, with a little grit. */
function membrane(): Tile {
  const tile = new Tile(Math.round(1 * DENSITY * 0.3), Math.round(1 * DENSITY * 0.3));
  tile.fill([0.92, 0.92, 0.92], 0.5);
  tile.grain(0.12, 0.3, 97);
  tile.blotches(70, 0.06, 101);
  return tile;
}

/** Mown grass from above: strokes of many greens, with the odd dry one. */
function lawn(): Tile {
  const tile = new Tile(900, 900);
  tile.fill(hex("#6c7947"), 0.3);
  const rnd = random(131);
  const greens = ["#7d8c54", "#6c7a44", "#8b9760", "#5f6d3c", "#969d6a", "#76834b"].map(hex);
  for (let i = 0; i < 52000; i++) {
    const base = greens[Math.floor(rnd() * greens.length)];
    const col = rnd() < 0.03 ? mix(base, hex("#a59f6c"), 0.6) : shade(base, 0.82 + rnd() * 0.36);
    const [x, y, a, l, h] = [rnd() * tile.w, rnd() * tile.h, rnd() * Math.PI * 2, 8 + rnd() * 16, 0.4 + rnd() * 0.6];
    for (let k = 0; k < l; k++) tile.rect(x + Math.cos(a) * k, y + Math.sin(a) * k, k < l * 0.6 ? 2 : 1, 1, (j) => tile.set(j, shade(col, 0.86 + (k / l) * 0.24), h * (0.6 + (k / l) * 0.4)));
  }
  tile.blotches(150, 0.12, 137);
  return tile;
}

/** Loose stones of mixed sizes: `size` in pixels, over `gap` of the darker bed between them. */
function stones(px: number, tones: string[], bed: string, size: [number, number], seed: number, count: number): Tile {
  const tile = new Tile(px, px);
  tile.fill(hex(bed), 0);
  const rnd = random(seed);
  const colours = tones.map(hex);
  for (let i = 0; i < count; i++) {
    const base = shade(colours[Math.floor(rnd() * colours.length)], 0.86 + rnd() * 0.26);
    const w = size[0] + rnd() * (size[1] - size[0]);
    const h = w * (0.65 + rnd() * 0.35);
    const lift = rnd() * 0.35;
    tile.rect(rnd() * px, rnd() * px, w, h, (j, u, v) => {
      const d = Math.hypot(u - 0.5, v - 0.5) * 2;
      if (d < 1) tile.set(j, shade(base, 1.04 - d * d * 0.3), lift + Math.sqrt(1 - d * d) * 0.65);
    });
  }
  return tile;
}

/** Poured or cast concrete: kerbs, sills and the pavement's slabs. */
function concrete(): Tile {
  const tile = new Tile(480, 480);
  tile.fill(hex("#b4b0a6"), 0.5);
  tile.grain(0.1, 0.3, 151);
  tile.blotches(26, 0.05, 157, 0.1);
  tile.blotches(140, 0.1, 163);
  return tile;
}

const MAKE: Record<SurfaceId, { draw: () => Tile; depth: number; normalScale: number; roughness: number; metalness?: number; perMetre: [number, number] }> = {
  brick: { draw: () => brickwork(false), depth: 3, normalScale: 1, roughness: 0.92, perMetre: [1.8, 1.5] },
  painted_brick: { draw: () => brickwork(true), depth: 3, normalScale: 0.8, roughness: 0.85, perMetre: [1.8, 1.5] },
  stone: { draw: stonework, depth: 4, normalScale: 1.1, roughness: 0.95, perMetre: [2.4, 2.4] },
  timber: { draw: boarding, depth: 3, normalScale: 0.9, roughness: 0.8, perMetre: [1.2, 2.4] },
  weatherboard: { draw: weatherboards, depth: 4, normalScale: 1, roughness: 0.75, perMetre: [1.2, 1.2] },
  logs: { draw: logs, depth: 16, normalScale: 1, roughness: 0.82, perMetre: [2.4, 1.44] },
  ashlar: { draw: ashlar, depth: 2, normalScale: 0.8, roughness: 0.9, perMetre: [2.4, 1.6] },
  thatch: { draw: thatch, depth: 4, normalScale: 1.1, roughness: 1, perMetre: [1.2, 1.2] },
  render: { draw: rendering, depth: 1.2, normalScale: 0.6, roughness: 0.96, perMetre: [1.6, 1.6] },
  slate: { draw: slates, depth: 2.5, normalScale: 1, roughness: 0.72, perMetre: [1.2, 1] },
  clay_tile: { draw: clayTiles, depth: 4, normalScale: 1, roughness: 0.8, perMetre: [1, 1] },
  shingle: { draw: shingles, depth: 2.5, normalScale: 1, roughness: 0.95, perMetre: [0.99, 0.84] },
  zinc: { draw: zinc, depth: 4, normalScale: 0.8, roughness: 0.4, metalness: 0.55, perMetre: [1, 1] },
  membrane: { draw: membrane, depth: 1, normalScale: 0.5, roughness: 0.9, perMetre: [1, 1] },
  lawn: { draw: lawn, depth: 2.5, normalScale: 0.8, roughness: 0.95, perMetre: [1.8, 1.8] },
  asphalt: { draw: () => stones(600, ["#5b5c5d", "#66676a", "#4f5052", "#77756f"], "#3b3c3e", [4, 11], 167, 26000), depth: 1.6, normalScale: 0.7, roughness: 0.93, perMetre: [1.2, 1.2] },
  gravel: { draw: () => stones(700, ["#c9bda6", "#b5a88f", "#d8cfbd", "#a39783", "#beb4a4", "#968c7c"], "#6e6454", [12, 30], 173, 9000), depth: 5, normalScale: 1, roughness: 0.95, perMetre: [0.9, 0.9] },
  concrete: { draw: concrete, depth: 1, normalScale: 0.5, roughness: 0.92, perMetre: [1.2, 1.2] },
};

/** Each surface's drawn canvases, kept for the page's life: every viewer and stills renderer makes its textures from the same ones. */
/** `tile` is kept only until the normal canvas is drawn from it. */
const drawn = new Map<SurfaceId, { tile?: Tile; colour: HTMLCanvasElement; normals?: HTMLCanvasElement | null } | null>();

/** The surface's colour canvas, and its normal canvas when `relief` asks for it (drawn the first time it's asked for). */
function draw(id: SurfaceId, relief: boolean) {
  if (!drawn.has(id)) {
    const tile = MAKE[id].draw();
    const colour = tile.colourCanvas();
    drawn.set(id, colour ? { tile, colour } : null);
  }
  const made = drawn.get(id);
  if (made?.tile && relief) {
    made.normals = made.tile.normalCanvas(MAKE[id].depth);
    delete made.tile;
  }
  return made ?? null;
}

/** A surface's textures, with its relief as a normal map when `relief`; null where there's no canvas (tests, the server). */
export function makeSurface(id: SurfaceId, relief = true): Surface | null {
  const spec = MAKE[id];
  const canvases = draw(id, relief);
  if (!canvases) return null;
  const { colour, normals } = canvases;
  const texture = (canvas: HTMLCanvasElement, srgb: boolean) => {
    const t = new THREE.CanvasTexture(canvas);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    return t;
  };
  return {
    map: texture(colour, true),
    ...(relief && normals ? { normalMap: texture(normals, false) } : {}),
    size: spec.perMetre,
    normalScale: spec.normalScale,
    roughness: spec.roughness,
    ...(spec.metalness ? { metalness: spec.metalness } : {}),
  };
}

/**
 * UVs in metres ÷ tile size, laid in world space: up the face is height and
 * across it is the horizontal distance along the face, so courses line up
 * from one piece of wall to the next, round windows and across corners.
 * Faces looking up or down take plan x and y. `matrix` places the geometry in
 * the world (three's axes: y up).
 */
export function worldUVs(geometry: THREE.BufferGeometry, matrix: THREE.Matrix4, size: readonly [number, number]) {
  const position = geometry.attributes.position as THREE.BufferAttribute;
  if (!geometry.attributes.normal) geometry.computeVertexNormals();
  const normal = geometry.attributes.normal as THREE.BufferAttribute;
  const turn = new THREE.Matrix3().getNormalMatrix(matrix);
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  const uv = new Float32Array(position.count * 2);
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i).applyMatrix4(matrix);
    n.fromBufferAttribute(normal, i).applyMatrix3(turn).normalize();
    let u: number;
    let v: number;
    if (Math.abs(n.y) > 0.7) {
      u = p.x;
      v = -p.z;
    } else {
      // To the right, seen from outside: (nz, 0, −nx) over its length.
      const len = Math.hypot(n.x, n.z) || 1;
      u = (p.x * n.z - p.z * n.x) / len;
      v = p.y;
    }
    uv[i * 2] = u / size[0];
    uv[i * 2 + 1] = v / size[1];
  }
  geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
}

/**
 * Uneven colour over metres, laid in the world and not in the tile, so a wall
 * or lawn never shows the tile repeating: `amount` is how far it strays, and
 * `patch` how wide a patch is, m. `grime` darkens the foot of a wall, where
 * rain splashes it.
 */
export function weathered<M extends THREE.MeshStandardMaterial>(material: M, amount: number, patch: number, grime = 0): M {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vPlace;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvPlace = (modelMatrix * vec4(position, 1.0)).xyz;");
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
varying vec3 vPlace;
float wHash(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
float wNoise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(wHash(i), wHash(i + vec3(1, 0, 0)), f.x), mix(wHash(i + vec3(0, 1, 0)), wHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(wHash(i + vec3(0, 0, 1)), wHash(i + vec3(1, 0, 1)), f.x), mix(wHash(i + vec3(0, 1, 1)), wHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}`,
      )
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
{
  vec3 q = vPlace / ${patch.toFixed(3)} + 50.0;
  float n = wNoise(q) * 0.55 + wNoise(q * 2.7) * 0.3 + wNoise(q * 7.1) * 0.15;
  diffuseColor.rgb *= 1.0 + (n - 0.5) * ${(amount * 2).toFixed(3)};
  ${grime ? `diffuseColor.rgb *= 1.0 - ${grime.toFixed(3)} * (1.0 - smoothstep(0.0, 0.25 + n * 0.7, vPlace.y));` : ""}
}`,
      );
  };
  material.customProgramCacheKey = () => `weathered/${amount}/${patch}/${grime}`;
  return material;
}
