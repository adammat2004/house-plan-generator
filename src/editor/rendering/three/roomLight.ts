import type { RoomInterior } from "./interiorModel";

/**
 * Where a room's light comes from and where it lands, as samples to average:
 * each picks a spot on a window (or a lamp) that lights the room directly,
 * and follows a ray from one to a wall, floor or ceiling, which then lights
 * the room in its own colour. Drawing the room by many of these in turn adds
 * up to soft shadows and light that has bounced. Pure numbers in three's
 * frame (y up, plan y is −z), so it can be tested without WebGL.
 */

export type Vec = [number, number, number];

/** Something that gives light: a flat patch facing `dir`, or with no size, a point. */
export interface Emitter {
  at: Vec;
  dir: Vec;
  /** Half its extent along two directions. */
  u: Vec;
  v: Vec;
  /** Candela straight ahead, per channel: brightness × area. Falls off with the cosine to the side. */
  power: Vec;
  /** A beam (the sun through a window) rather than a glow: it lights only by what it lands on. */
  beam?: boolean;
}

/** A light for one sample: a point facing `dir`, with the brightness of the whole it stands in for. */
export interface Glow {
  at: Vec;
  dir: Vec;
  power: Vec;
}

export interface Surfaces {
  /** How much of each colour they give back, 0–1. */
  floor: Vec;
  wall: Vec;
  ceiling: Vec;
}

const scale = (v: Vec, k: number): Vec => [v[0] * k, v[1] * k, v[2] * k];
const plus = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const times = (a: Vec, b: Vec): Vec => [a[0] * b[0], a[1] * b[1], a[2] * b[2]];
const strength = (v: Vec) => v[0] * 0.3 + v[1] * 0.59 + v[2] * 0.11;

export interface LightLevels {
  /** Brightness of the sky seen through the glass, per channel. */
  window: Vec;
  /** Candela of all the lamps together, per channel. */
  lamps: Vec;
  /** The sun's strength square on, per channel, and the way it travels; absent when it isn't out. */
  sun?: { power: Vec; dir: Vec };
}

/** Everything that lights a room. */
export function emittersOf(room: RoomInterior, levels: LightLevels): Emitter[] {
  const out: Emitter[] = [];
  for (const w of room.windows) {
    const area = w.width * (w.z1 - w.z0);
    const dir: Vec = [w.into.x, 0, -w.into.y];
    const patch = {
      at: [w.at.x + w.into.x * 0.02, (w.z0 + w.z1) / 2, -(w.at.y + w.into.y * 0.02)] as Vec,
      dir,
      u: scale([w.into.y, 0, w.into.x], w.width * 0.46),
      v: [0, (w.z1 - w.z0) * 0.46, 0] as Vec,
    };
    out.push({ ...patch, power: scale(levels.window, area) });
    if (!levels.sun) continue;
    const { dir: d, power } = levels.sun;
    const through = d[0] * dir[0] + d[2] * dir[2];
    if (through > 0.05) out.push({ ...patch, dir: d, power: scale(power, (through * area) / Math.PI), beam: true });
  }
  const lamps = [...room.lights, ...room.lamps];
  // A downlight is a small part of many; a pendant or table lamp counts for more.
  const share = (kind: string) => (kind === "pendant" ? 3 : 1);
  const total = lamps.reduce((sum, l) => sum + share(l.kind), 0);
  const point = (at: Vec, up: number, power: Vec) => out.push({ at, dir: [0, up, 0], u: [0.05, 0, 0], v: [0, 0, 0.05], power });
  // A point's light spread over a half-sphere by the cosine: four times as strong ahead as all round.
  const all = scale(levels.lamps, 4);
  for (const l of lamps) {
    const own = scale(all, share(l.kind) / total);
    const at = (z: number): Vec => [l.at.x, z, -l.at.y];
    if (l.kind === "downlight") point(at(l.z - 0.03), -1, own);
    else if (l.kind === "pendant") {
      point(at(l.z - (l.drop ?? 0.4) - 0.01), -1, scale(own, 0.75));
      point(at(l.z - (l.drop ?? 0.4) + 0.2), 1, scale(own, 0.25));
    } else {
      point(at(l.z + 0.19), -1, scale(own, 0.45));
      point(at(l.z + 0.37), 1, scale(own, 0.55));
    }
  }
  if (!lamps.length) point([(room.bounds.minX + room.bounds.maxX) / 2, room.ceilingZ - 0.1, -(room.bounds.minY + room.bounds.maxY) / 2], -1, all);
  return out.filter((e) => strength(e.power) > 1e-4);
}

/** The first of the room's faces a ray meets: the floor, the ceiling or a wall, whichever way its outline runs. */
function landing(room: RoomInterior, from: Vec, dir: Vec): { at: Vec; normal: Vec; face: keyof Surfaces } | null {
  let best: { t: number; normal: Vec; face: keyof Surfaces } | null = null;
  const meet = (t: number, normal: Vec, face: keyof Surfaces) => {
    if (t > 1e-3 && (!best || t < best.t)) best = { t, normal, face };
  };
  if (dir[1] < -1e-6) meet((room.floorZ + 0.04 - from[1]) / dir[1], [0, 1, 0], "floor");
  if (dir[1] > 1e-6) meet((room.ceilingZ - from[1]) / dir[1], [0, -1, 0], "ceiling");
  for (const { outer, holes } of room.clear)
    for (const ring of [outer, ...holes])
      ring.forEach((a, i) => {
        const b = ring[(i + 1) % ring.length];
        const [ex, ez] = [b.x - a.x, -(b.y - a.y)];
        const cross = dir[0] * ez - dir[2] * ex;
        if (Math.abs(cross) < 1e-9) return;
        const [wx, wz] = [a.x - from[0], -a.y - from[2]];
        const t = (wx * ez - wz * ex) / cross;
        const s = (wx * dir[2] - wz * dir[0]) / cross;
        if (s < 0 || s > 1) return;
        const length = Math.hypot(ex, ez);
        const n: Vec = [ez / length, 0, -ex / length];
        // Facing back the way the ray came.
        meet(t, n[0] * dir[0] + n[2] * dir[2] > 0 ? scale(n, -1) : n, "wall");
      });
  const hit = best as { t: number; normal: Vec; face: keyof Surfaces } | null;
  return hit && { at: plus(from, scale(dir, hit.t)), normal: hit.normal, face: hit.face };
}

/** A direction off a face, likelier the squarer it is to it (by the cosine). */
function scattered(normal: Vec, rnd: () => number): Vec {
  const angle = rnd() * Math.PI * 2;
  const r = Math.sqrt(rnd());
  const [x, y, z] = [Math.cos(angle) * r, Math.sin(angle) * r, Math.sqrt(1 - r * r)];
  const side: Vec = Math.abs(normal[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  const u: Vec = [side[1] * normal[2] - side[2] * normal[1], side[2] * normal[0] - side[0] * normal[2], side[0] * normal[1] - side[1] * normal[0]];
  const l = Math.hypot(...u);
  const a = scale(u, 1 / l);
  const b: Vec = [normal[1] * a[2] - normal[2] * a[1], normal[2] * a[0] - normal[0] * a[2], normal[0] * a[1] - normal[1] * a[0]];
  return plus(plus(scale(a, x), scale(b, y)), scale(normal, z));
}

function pick(emitters: readonly Emitter[], at: number): { emitter: Emitter; chance: number } | null {
  const total = emitters.reduce((sum, e) => sum + strength(e.power), 0);
  if (!total) return null;
  let left = at * total;
  for (const emitter of emitters) {
    left -= strength(emitter.power);
    if (left <= 0) return { emitter, chance: strength(emitter.power) / total };
  }
  const last = emitters[emitters.length - 1];
  return { emitter: last, chance: strength(last.power) / total };
}

const on = (e: Emitter, s: number, t: number): Vec => plus(e.at, plus(scale(e.u, s * 2 - 1), scale(e.v, t * 2 - 1)));

/** A number between 0 and 1 that fills the range evenly as `i` counts up. */
function halton(i: number, base: number): number {
  let [f, r] = [1, 0];
  for (let n = i + 1; n > 0; n = Math.floor(n / base)) {
    f /= base;
    r += f * (n % base);
  }
  return r;
}

/** How often a sample's bounce is the second one rather than the first. */
const SECOND = 0.35;

/** The `i`th sample of a room's light: one direct, and one bounced off something in it. */
export function lightSample(room: RoomInterior, emitters: readonly Emitter[], surfaces: Surfaces, i: number, rnd: () => number): { direct: Glow | null; bounced: Glow | null } {
  const glows = emitters.filter((e) => !e.beam);
  const first = pick(glows, halton(i, 5));
  const direct = first && { at: on(first.emitter, halton(i, 2), halton(i, 3)), dir: first.emitter.dir, power: scale(first.emitter.power, 1 / first.chance) };

  const source = pick(emitters, halton(i, 7));
  let bounced: Glow | null = null;
  if (source) {
    const { emitter: e, chance } = source;
    const from = on(e, rnd(), rnd());
    let hit = landing(room, from, e.beam ? e.dir : scattered(e.dir, rnd));
    let power = scale(e.power, 1 / chance);
    if (hit) {
      power = times(power, surfaces[hit.face]);
      const twice = rnd() < SECOND;
      if (twice) {
        hit = landing(room, plus(hit.at, scale(hit.normal, 0.01)), scattered(hit.normal, rnd));
        if (hit) power = times(power, surfaces[hit.face]);
      }
      if (hit) bounced = { at: hit.at, dir: hit.normal, power: scale(power, 1 / (twice ? SECOND : 1 - SECOND)) };
    }
  }
  return { direct, bounced };
}

/**
 * How brightly a room is lit overall, on its walls, floor and ceiling alike
 * once the light has been round it: what a camera's meter would go by.
 */
export function brightness(room: RoomInterior, emitters: readonly Emitter[], surfaces: Surfaces): number {
  const { minX, maxX, minY, maxY } = room.bounds;
  const [w, d, h] = [maxX - minX, maxY - minY, room.ceilingZ - room.floorZ];
  const [flat, upright] = [w * d, 2 * (w + d) * h];
  const area = 2 * flat + upright;
  const kept = (flat * (strength(surfaces.floor) + strength(surfaces.ceiling)) + upright * strength(surfaces.wall)) / area;
  return emitters.reduce((sum, e) => sum + strength(e.power), 0) / area / (1 - Math.min(0.85, kept * 0.9));
}
