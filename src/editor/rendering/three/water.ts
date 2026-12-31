import * as THREE from "three";
import type { Point2 } from "@/domain/plan/types";
import { random } from "./materialTextures";

/**
 * Pools: the tiled basin under it and the water
 * in it. Nothing here knows about the garden, so a pool indoors can be drawn
 * with the same pieces.
 */

export { poolRing, type PoolShape } from "../scene/poolShape";

/** Depth of the water's floor under the ground, and of its surface, m. */
export const POOL_FLOOR = 1.45;
export const WATER_LEVEL = 0.1;

/** Small square tiles in a few blues, one texture repeat to `TILE_REPEAT` m. */
const TILE_REPEAT = 1.2;
export function poolTiles(): THREE.Texture | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  const g = canvas.getContext("2d");
  if (!g) return null;
  g.fillStyle = "#cfe6e6";
  g.fillRect(0, 0, 256, 256);
  const rnd = random(87);
  const n = 12;
  const s = 256 / n;
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      g.fillStyle = `hsl(${186 + rnd() * 12} ${44 + rnd() * 14}% ${62 + rnd() * 14}%)`;
      g.fillRect(i * s + 1, j * s + 1, s - 2, s - 2);
    }
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Ripples: slopes of a few crossing waves that meet at the tile's edges. */
export function ripples(): THREE.Texture | null {
  if (typeof document === "undefined") return null;
  const N = 256;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = N;
  const g = canvas.getContext("2d");
  if (!g) return null;
  const image = g.createImageData(N, N);
  const rnd = random(33);
  const waves = Array.from({ length: 14 }, () => ({ kx: Math.round((rnd() - 0.5) * 16), ky: Math.round((rnd() - 0.5) * 16), phase: rnd() * 6.3 }));
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      let [dx, dy] = [0, 0];
      for (const { kx, ky, phase } of waves) {
        const c = Math.cos(((x * kx + y * ky) / N) * Math.PI * 2 + phase) / Math.max(1.5, Math.hypot(kx, ky));
        dx += c * kx * 0.06;
        dy += c * ky * 0.06;
      }
      const i = (y * N + x) * 4;
      image.data[i] = 128 - Math.max(-1, Math.min(1, dx)) * 90;
      image.data[i + 1] = 128 + Math.max(-1, Math.min(1, dy)) * 90;
      image.data[i + 2] = 235;
      image.data[i + 3] = 255;
    }
  g.putImageData(image, 0, 0);
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Water seen from above: clear enough to show the tiles, with the sky in it. `lift` is its normal map in full detail. */
export function waterMaterial(lift: THREE.Texture | null): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color: "#2e9fb4", transparent: true, opacity: 0.5, roughness: 0.06, metalness: 0.05, depthWrite: false, ...(lift ? { normalMap: lift, normalScale: new THREE.Vector2(0.22, 0.22) } : {}) });
}

const shapeOf = (ring: readonly Point2[]) => new THREE.Shape(ring.map((p) => new THREE.Vector2(p.x, p.y)));

/** A flat face over a ring, `y` up, its texture laid in metres over `repeat`. The ring's y runs away from the front (three's −z). */
export function flat(ring: readonly Point2[], y: number, repeat = 1, holes: ReadonlyArray<readonly Point2[]> = []): THREE.BufferGeometry {
  const shape = shapeOf(ring);
  shape.holes.push(...holes.map((h) => new THREE.Path(h.map((p) => new THREE.Vector2(p.x, p.y)))));
  const g = new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2).translate(0, y, 0);
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / repeat, uv.getY(i) / repeat);
  return g;
}

/** A pool's floor and the inside of its walls, from `top` down to its floor. */
export function basin(ring: readonly Point2[], top: number, floor = POOL_FLOOR): THREE.BufferGeometry[] {
  const position: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  let run = 0;
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length];
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const base = position.length / 3;
    position.push(a.x, top, -a.y, b.x, top, -b.y, b.x, -floor, -b.y, a.x, -floor, -a.y);
    uv.push(run / TILE_REPEAT, top / TILE_REPEAT, (run + length) / TILE_REPEAT, top / TILE_REPEAT, (run + length) / TILE_REPEAT, -floor / TILE_REPEAT, run / TILE_REPEAT, -floor / TILE_REPEAT);
    // Wound to be seen from inside.
    index.push(base, base + 1, base + 2, base, base + 2, base + 3);
    run += length;
  });
  const walls = new THREE.BufferGeometry();
  walls.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  walls.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  walls.setIndex(index);
  walls.computeVertexNormals();
  return [flat(ring, -floor, TILE_REPEAT), walls];
}
