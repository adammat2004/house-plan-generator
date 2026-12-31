import * as THREE from "three";
import type { Garden } from "../scene/garden";
import { random } from "./materialTextures";

/**
 * The country round the plot: fields in a loose grid, turned a little from
 * the house so nothing lines up with it, with hedgerows and trees along
 * their edges. The plot stands inside one of them. The ground's tint and
 * the hedgerows are worked out from the same grid, so they always meet.
 */
export interface Fields {
  x: number;
  y: number;
  turn: number;
  /** A field's size along each of its sides, m. */
  w: number;
  h: number;
}

/** How far out hedgerows go: past it the haze has them. */
const REACH = 210;

export function fieldsRound(site: Garden): Fields {
  const { plot } = site;
  const [w, h] = [site.lay.plot.maxX - site.lay.plot.minX, site.lay.plot.maxY - site.lay.plot.minY];
  // Its own field is big enough that no hedgerow comes near the garden.
  const across = Math.hypot(w, h) + 44;
  return { x: (plot.minX + plot.maxX) / 2, y: (plot.minY + plot.maxY) / 2, turn: 0.31, w: across * 1.05, h: across };
}

export interface FieldEdges {
  bushes: Array<{ x: number; y: number; s: number }>;
  trees: Array<{ x: number; y: number; s: number }>;
}

/** What grows along the fields' edges, with gaps, and nothing in the street. */
export function fieldEdges(f: Fields, inStreet: (x: number, y: number) => boolean): FieldEdges {
  const rnd = random(733);
  const [c, s] = [Math.cos(f.turn), Math.sin(f.turn)];
  const edges: FieldEdges = { bushes: [], trees: [] };
  const run = (size: number, other: number, place: (at: number, along: number) => { x: number; y: number }) => {
    for (let k = -Math.ceil(REACH / size); k <= Math.ceil(REACH / size); k++) {
      const at = (k + 0.5) * size;
      // Each field's length of hedge is thick, thin or not there at all.
      for (let j = -Math.ceil(REACH / other); j <= Math.ceil(REACH / other); j++) {
        const thick = rnd();
        if (thick < 0.12) continue;
        for (let t = (j - 0.5) * other; t < (j + 0.5) * other; t += 1.7 + rnd() * 0.5) {
          const p = place(at + (rnd() - 0.5) * 0.7, t);
          const [x, y] = [f.x + p.x * c - p.y * s, f.y + p.x * s + p.y * c];
          const far = Math.hypot(p.x, p.y);
          if (far > REACH || inStreet(x, y)) continue;
          const roll = rnd();
          if (roll < 0.045 + thick * 0.05) edges.trees.push({ x, y, s: 1.9 + rnd() * 2.1 });
          if (roll > 0.06) edges.bushes.push({ x, y, s: 0.95 + rnd() * 0.75 + thick * 0.35 });
        }
      }
    }
  };
  run(f.w, f.h, (at, along) => ({ x: at, y: along }));
  run(f.h, f.w, (at, along) => ({ x: along, y: at }));
  return edges;
}

/** Tints a ground material field by field: pasture, hay, plough and crops in rows, all left plain in the plot's own. */
export function fielded<M extends THREE.Material>(material: M, f: Fields): M {
  const before = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  const n = (v: number) => v.toFixed(4);
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <roughnessmap_fragment>",
      `{
  vec2 off = vec2(vPlace.x - ${n(f.x)}, -vPlace.z - ${n(f.y)});
  vec2 at = vec2(off.x * ${n(Math.cos(f.turn))} + off.y * ${n(Math.sin(f.turn))}, off.y * ${n(Math.cos(f.turn))} - off.x * ${n(Math.sin(f.turn))});
  vec2 cell = floor(at / vec2(${n(f.w)}, ${n(f.h)}) + 0.5);
  float pick = wHash(vec3(cell * 7.3 + 41.0, 3.0));
  float rows = at.y;
  if (wHash(vec3(cell * 3.1 + 17.0, 9.0)) > 0.5) rows = at.x;
  // Rows fade out before they get too fine to draw.
  float line = sin(rows * 2.6) * (1.0 - smoothstep(0.5, 1.6, fwidth(rows) * 2.6));
  vec3 tint = pick < 0.3 ? vec3(0.86, 0.94, 0.8) : pick < 0.52 ? vec3(1.42, 1.2, 0.98) * (1.0 + line * 0.05) : pick < 0.68 ? vec3(1.12, 0.84, 0.86) * (1.0 + line * 0.1) : pick < 0.86 ? vec3(0.72, 0.9, 0.66) * (1.0 + line * 0.1) : vec3(1.12, 1.1, 0.92);
  if (dot(cell, cell) > 0.5) diffuseColor.rgb *= tint;
}
#include <roughnessmap_fragment>`,
    );
  };
  material.customProgramCacheKey = () => `${key}/fields/${[f.x, f.y, f.turn, f.w, f.h].map(n).join()}`;
  return material;
}
