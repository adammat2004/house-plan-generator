import type { Furniture } from "@/domain/plan/types";
import { standingHeights } from "../assets/manifest";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Rect } from "@/domain/geometry/vector";
import type { Point2, WorktopMaterial } from "@/domain/plan/types";
import type { InteriorStyle } from "@/domain/project/schema";
import { METAL_LOOK, TILE_SHADE } from "@/domain/interior/fittings";
import { WORKTOP_SWATCH } from "@/domain/interior/furnitureColours";
import { modelFurnitureColour } from "../scene/style";
import type { Plate } from "./plates";
import type { Curtain, Detail, DetailTone, RoomInterior, WallFace } from "./interiorModel";
import { artTexture, woodTexture } from "./interiorTextures";
import { crockeryColour, fixtureShape } from "./fixtures";
import { tileSurface, worktopPicture, type WallTile } from "./tileTextures";

/**
 * The rooms' insides as meshes: what `interiorModel` works out from the plan,
 * merged by material so a whole house adds only a few dozen draws. The group
 * is marked in two parts, so the viewer can show the ceilings only from
 * inside and leave the rest on in the open "dollhouse" too.
 */

const TONES: Record<Exclude<DetailTone, "front" | "wood" | "counter">, THREE.MeshStandardMaterialParameters> = {
  trim: { color: "#f3f1ec", roughness: 0.5 },
  tile: { color: "#ffffff", roughness: 0.18 },
  splash: { color: "#ffffff", roughness: 0.15 },
  worktop: { color: "#8f8a82", roughness: 0.35 },
  sink: { color: "#f4f2ec", roughness: 0.18 },
  metal: { color: "#a9a59d", roughness: 0.32, metalness: 0.85 },
  dark: { color: "#33302c", roughness: 0.5, metalness: 0.3 },
  black_glass: { color: "#0e0f10", roughness: 0.08, metalness: 0 },
  glass: { color: "#dfe9ec", roughness: 0.05, transparent: true, opacity: 0.2, depthWrite: false },
  // Pale as the room it would show: real metal has only the sky and the ground outside to reflect, and looks black.
  mirror: { color: "#c6d0d2", roughness: 0.06 },
  mount: { color: "#f7f5ef", roughness: 0.9 },
  art: { color: "#ffffff", roughness: 0.85 },
};

/** Shuts the doors of the room being looked at, which would otherwise stand half across the view, and opens the rest as drawn. */
export function shutDoorsOf(house: THREE.Object3D, room: RoomInterior | null) {
  const shut = new Map((room?.doors ?? []).map((d) => [d.openingId, d]));
  for (const leaf of house.children) {
    if (!leaf.userData.leaf) continue;
    const open = (leaf.userData.open ??= { x: leaf.position.x, z: leaf.position.z, turn: leaf.rotation.y });
    const to = shut.get(leaf.userData.openingId);
    leaf.position.x = to ? to.at.x : open.x;
    leaf.position.z = to ? -to.at.y : open.z;
    leaf.rotation.y = to ? to.angle : open.turn;
  }
}

/** The parts of a house's interior the viewer switches on and off. */
export interface InteriorGroup {
  group: THREE.Group;
  /** Ceilings and what hangs from them: from inside only. */
  overhead: THREE.Group;
}

interface Textures {
  /** Kept by the scene's texture cache, which frees them. */
  keep(key: string, make: () => THREE.Texture | null): THREE.Texture | null;
}

const WHITE_GLOW = new THREE.Color("#ffe2b8");

/** A box with UVs in metres on every face, so tiles and grain keep their size. */
function box(r: Rect, z0: number, z1: number, grain = false): THREE.BufferGeometry {
  const [w, h, d] = [r.maxX - r.minX, z1 - z0, r.maxY - r.minY];
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv as THREE.BufferAttribute;
  const [cx, cz] = [(r.minX + r.maxX) / 2, -(r.minY + r.maxY) / 2];
  for (let i = 0; i < 24; i++) {
    const face = Math.floor(i / 4);
    const [fw, fh] = face < 2 ? [d, h] : face < 4 ? [w, d] : [w, h];
    // From the wall's own corner, so tiles carry on across the boxes along it.
    const u = uv.getX(i) * fw + (face < 2 ? cz : cx) - fw / 2;
    const v = uv.getY(i) * fh + (face < 2 || face > 3 ? z0 : 0);
    // Grain runs along the longer side.
    if (grain && fh > fw) uv.setXY(i, v, u);
    else uv.setXY(i, u, v);
  }
  g.translate(cx, (z0 + z1) / 2, cz);
  return g;
}

/** A curtain panel: a sheet in soft folds. */
function curtain(c: Curtain): THREE.BufferGeometry {
  const steps = Math.max(24, Math.round(c.width * 110));
  const g = new THREE.PlaneGeometry(c.width, c.z1 - c.z0, steps, 6);
  const p = g.attributes.position;
  const folds = Math.max(3, Math.round(c.width / 0.085));
  for (let i = 0; i < p.count; i++) {
    const s = p.getX(i) / c.width + 0.5;
    const up = p.getY(i) / (c.z1 - c.z0) + 0.5;
    // Pleats: even at the top, loosening towards the floor.
    const wave = Math.sin(s * folds * Math.PI * 2 + Math.sin(s * 9) * 0.5 * (1 - up));
    p.setZ(i, 0.075 + wave * (0.022 + 0.014 * (1 - up)));
  }
  g.computeVertexNormals();
  g.rotateY(Math.atan2(c.into.x, -c.into.y));
  g.translate(c.at.x, (c.z0 + c.z1) / 2, -c.at.y);
  return g;
}

const lathe = (points: Array<[number, number]>, segments = 28) => new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(r, y)), segments);
const at = (g: THREE.BufferGeometry, p: Point2, z: number) => g.translate(p.x, z, -p.y);

/** How far a wall's one face hangs in front of the pieces the wall is built from. */
const SKIN = 0.002;

/** A wall's face as upright strips between its doors and windows, with UVs in metres. */
export function wallSkin(w: WallFace): THREE.BufferGeometry | null {
  const stops = [...new Set([w.from, w.to, ...w.holes.flatMap((h) => [h.from, h.to])])].filter((s) => s >= w.from && s <= w.to).sort((a, b) => a - b);
  const [position, normal, uv, index]: number[][] = [[], [], [], []];
  const line = w.line + (w.horizontal ? w.into.y : w.into.x) * SKIN;
  const put = (s0: number, s1: number, z0: number, z1: number) => {
    if (s1 - s0 < 1e-4 || z1 - z0 < 1e-4) return;
    const n = position.length / 3;
    for (const [s, z] of [[s0, z0], [s1, z0], [s1, z1], [s0, z1]]) {
      position.push(w.horizontal ? s : line, z, -(w.horizontal ? line : s));
      normal.push(w.into.x, 0, -w.into.y);
      uv.push(s, z);
    }
    // Wound to face into the room.
    const turned = w.horizontal ? w.into.y > 0 : w.into.x < 0;
    index.push(...(turned ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3]).map((i) => i + n));
  };
  for (let i = 0; i + 1 < stops.length; i++) {
    const [s0, s1] = [stops[i], stops[i + 1]];
    let z = w.z0;
    for (const h of w.holes.filter((x) => x.from < s1 - 1e-6 && x.to > s0 + 1e-6).sort((a, b) => a.z0 - b.z0)) {
      put(s0, s1, z, Math.min(h.z0, w.z1));
      z = Math.max(z, h.z1);
    }
    put(s0, s1, z, w.z1);
  }
  if (!index.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  return g.setIndex(index);
}

/** Merges geometries that share a material into one mesh. */
function merged(parts: THREE.BufferGeometry[], material: THREE.Material, shadow = true): THREE.Mesh | null {
  if (!parts.length) return null;
  const flat = parts.map((g) => (g.index ? g.toNonIndexed() : g));
  const geometry = flat.length > 1 ? mergeGeometries(flat) : flat[0].clone();
  for (const g of new Set([...parts, ...flat])) g.dispose();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = shadow;
  mesh.receiveShadow = true;
  return mesh;
}

/** A flat shape on the plan, facing down at height `z`. */
function soffit(shape: NonNullable<Plate["shape"]>, z: number): THREE.BufferGeometry {
  const outline = new THREE.Shape(shape.outer.map((p) => new THREE.Vector2(p.x, p.y)));
  outline.holes.push(...shape.holes.map((h) => new THREE.Path(h.map((p) => new THREE.Vector2(p.x, p.y)))));
  const g = new THREE.ShapeGeometry(outline);
  // Laid flat it faces up; turned over, down.
  g.rotateX(-Math.PI / 2).translate(0, z, 0);
  const index = g.index!;
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i);
    index.setX(i, index.getX(i + 1));
    index.setX(i + 1, a);
  }
  g.computeVertexNormals();
  return g;
}

const metalLook = (metal: string | undefined): THREE.MeshStandardMaterialParameters => {
  const look = METAL_LOOK[metal as keyof typeof METAL_LOOK];
  return look ? { color: look.shade, roughness: look.roughness, metalness: look.metalness } : TONES.metal;
};

/** What a box of a tone is made of: its colour, and the picture on it where it has one. */
function materialOf(tone: DetailTone, style: InteriorStyle | undefined, colour: string | undefined, finish: string | undefined, metres: Textures["keep"]): THREE.MeshStandardMaterialParameters {
  const wood = () => {
    const map = metres("wood", woodTexture);
    return map ? { map } : {};
  };
  if (tone === "front") return { color: colour ?? modelFurnitureColour(style, "cabinet"), roughness: 0.55 };
  if (tone === "wood") return { color: colour ?? modelFurnitureColour(style, "wood"), roughness: 0.6, ...wood() };
  if (tone === "counter") {
    const top = (finish ?? "white_stone") as WorktopMaterial;
    const { shade, roughness } = WORKTOP_SWATCH[top];
    if (top === "oak") return { color: shade, roughness, ...wood() };
    const map = top === "steel" ? null : metres(`worktop/${top}`, () => worktopPicture(top));
    return map ? { map, roughness } : { color: shade, roughness, ...(top === "steel" ? { metalness: 0.85 } : {}) };
  }
  if (tone === "metal") return metalLook(finish);
  if (tone === "splash" && finish === "glass") return { color: "#b9c8c2", roughness: 0.06 };
  if ((tone === "tile" || tone === "splash") && finish) {
    const { map, bumpMap, bumpScale, roughness } = tileSurface(finish as WallTile, metres);
    return map ? { map, roughness, ...(bumpMap ? { bumpMap, bumpScale } : {}) } : { color: TILE_SHADE[finish as WallTile], roughness };
  }
  return { ...TONES[tone], ...(colour ? { color: colour } : {}) };
}

export function buildInteriorScene(
  rooms: readonly RoomInterior[],
  ceilings: ReadonlyArray<Plate & { z: number }>,
  opts: { style: InteriorStyle | undefined; furnished: boolean; detail: boolean },
  textures: Textures,
): InteriorGroup {
  const group = new THREE.Group();
  const overhead = new THREE.Group();
  group.add(overhead);
  const add = (mesh: THREE.Mesh | null, to = group) => {
    if (!mesh) return;
    // Clicks go through to the room behind.
    mesh.raycast = () => undefined;
    mesh.userData.overhead = to === overhead;
    to.add(mesh);
  };
  const std = (p: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(p);
  const metres = (key: string, make: () => THREE.Texture | null) => textures.keep(`inside:${key}`, make);

  // Each wall in one piece over the many it's built from, whose joints would show as lines down it.
  const skins = new Map<string, THREE.BufferGeometry[]>();
  for (const room of rooms) for (const w of room.walls) {
    const g = wallSkin(w);
    if (g) skins.set(room.tones.walls, [...(skins.get(room.tones.walls) ?? []), g]);
  }
  for (const [color, parts] of skins) add(merged(parts, std({ color, roughness: 0.92 }), false));

  const boxes = new Map<string, { tone: DetailTone; style?: InteriorStyle; colour?: string; finish?: string; parts: THREE.BufferGeometry[] }>();
  const put = (d: Detail) => {
    if (d.tone === "mirror") {
      // By itself, as each shows something different.
      const glass = merged([box(d.rect, d.z0, d.z1)], std(TONES.mirror), false)!;
      glass.userData.mirror = true;
      return add(glass);
    }
    if (d.rect.maxX - d.rect.minX < 1e-4 || d.rect.maxY - d.rect.minY < 1e-4 || d.z1 - d.z0 < 1e-4) return;
    const styled = d.tone === "front" || d.tone === "wood";
    const style = styled ? (d.style ?? opts.style) : undefined;
    const key = `${d.tone}/${d.colour ?? style ?? ""}/${d.finish ?? ""}`;
    if (!boxes.has(key)) boxes.set(key, { tone: d.tone, style, colour: d.colour, finish: d.finish, parts: [] });
    boxes.get(key)!.parts.push(box(d.rect, d.z0, d.z1, d.tone === "wood" || (d.tone === "counter" && d.finish === "oak")));
  };
  for (const room of rooms) {
    room.fittings.forEach(put);
    if (opts.furnished) room.decor.filter((d) => d.tone !== "art").forEach(put);
  }
  for (const { tone, style, colour, finish, parts } of boxes.values()) add(merged(parts, std(materialOf(tone, style, colour, finish, metres)), tone !== "trim" && tone !== "glass"));

  if (opts.furnished) {
    const shapes = new Map<string, { look: THREE.MeshStandardMaterialParameters; parts: THREE.BufferGeometry[] }>();
    for (const f of rooms.flatMap((r) => r.fixtures)) {
      const style = f.kind === "ribs" ? (f.style ?? opts.style) : undefined;
      const key = f.kind === "ribs" ? `ribs/${f.colour ?? style ?? ""}` : f.kind === "crockery" ? `crockery/${crockeryColour(f.n)}` : f.metal;
      if (!shapes.has(key)) shapes.set(key, { look: f.kind === "ribs" ? materialOf("front", style, f.colour, undefined, metres) : f.kind === "crockery" ? { color: crockeryColour(f.n), roughness: 0.3, side: THREE.DoubleSide } : { ...metalLook(f.metal), side: THREE.DoubleSide }, parts: [] });
      shapes.get(key)!.parts.push(fixtureShape(f));
    }
    for (const { look, parts } of shapes.values()) add(merged(parts, std(look)));
  }

  // What stands on a piece rests on its top as drawn, which differs between designs.
  const rested = <T extends { z: number; on?: Furniture; style?: InteriorStyle }>(l: T, room: RoomInterior): T => (l.on ? { ...l, z: room.floorZ + standingHeights(l.on, l.style ?? opts.style).surface } : l);
  if (opts.furnished) {
    // Pictures: each its own abstract print, stretched over its frame.
    let n = 0;
    for (const d of rooms.flatMap((r) => r.decor.filter((x) => x.tone === "art"))) {
      const print = n++ % 4;
      const g = new THREE.BoxGeometry(d.rect.maxX - d.rect.minX, d.z1 - d.z0, d.rect.maxY - d.rect.minY);
      at(g, { x: (d.rect.minX + d.rect.maxX) / 2, y: (d.rect.minY + d.rect.maxY) / 2 }, (d.z0 + d.z1) / 2);
      const map = metres(`art${print}`, () => artTexture(print));
      add(merged([g], std({ ...TONES.art, color: map ? "#ffffff" : "#c9bba5", ...(map ? { map } : {}) }), false));
    }

    const byStyle = <T extends { style?: InteriorStyle }>(items: T[]) => {
      const out = new Map<InteriorStyle | undefined, T[]>();
      for (const i of items) out.set(i.style ?? opts.style, [...(out.get(i.style ?? opts.style) ?? []), i]);
      return out;
    };
    for (const [style, rugs] of byStyle(rooms.flatMap((r) => r.rugs))) {
      const parts = rugs.flatMap((rug) => rug.shape.map((polygon) => {
        const shape = new THREE.Shape(polygon.outer.map((p) => new THREE.Vector2(p.x, p.y)));
        const g = new THREE.ExtrudeGeometry(shape, { depth: 0.012, bevelEnabled: false });
        return g.rotateX(-Math.PI / 2).translate(0, rug.z + 0.041, 0);
      }));
      const map = metres("rug", rugTexture);
      add(merged(parts, std({ color: modelFurnitureColour(style, "rug"), roughness: 1, ...(map ? { map } : {}) }), false));
    }
    for (const [style, curtains] of byStyle(rooms.flatMap((r) => r.curtains))) {
      add(merged(curtains.map(curtain), std({ color: modelFurnitureColour(style, "curtain"), roughness: 0.95, side: THREE.DoubleSide })));
    }

    const lamps = rooms.flatMap((r) => r.lamps.filter((l) => !l.own).map((l) => rested(l, r)));
    const glow = std({ color: "#f3e8d6", emissive: WHITE_GLOW, emissiveIntensity: 0.75, roughness: 0.9, side: THREE.DoubleSide });
    add(merged(lamps.map((l) => at(lathe([[0.075, 0.36], [0.115, 0.2]]), l.at, l.z)), glow, false));
    const ceramic = std({ color: "#d9d0c2", roughness: 0.45 });
    add(
      merged(
        [
          ...lamps.map((l) => at(lathe([[0, 0], [0.055, 0], [0.075, 0.04], [0.07, 0.1], [0.025, 0.16], [0.012, 0.18], [0.012, 0.3]]), l.at, l.z)),
          ...rooms.flatMap((r) => r.vases.map((v) => rested(v, r))).map((v) => at(lathe([[0, 0], [0.05, 0], [0.085, 0.05], [0.09, 0.1], [0.055, 0.17], [0.035, 0.2], [0.042, 0.23], [0.036, 0.23], [0.03, 0.2]]), v.at, v.z)),
        ],
        ceramic,
      ),
    );
  }

  // Overhead: white ceilings, and the lights on them.
  const lidAt = ({ rect: r, shape }: Plate, z: number) =>
    shape ? soffit(shape, z) : new THREE.PlaneGeometry(r.maxX - r.minX, r.maxY - r.minY).rotateX(Math.PI / 2).translate((r.minX + r.maxX) / 2, z, -(r.minY + r.maxY) / 2);
  const lid = ceilings.map((c) => lidAt(c, c.z - 0.002));
  // Both sides cast, so the sun only comes in by the windows.
  add(merged(lid, std({ color: "#f6f4ef", roughness: 0.96, shadowSide: THREE.DoubleSide })), overhead);
  // A second lid, unseen, a little higher: so close under the first, the shadow map would let a line of sun in along the walls.
  const blind = merged(ceilings.map((c) => lidAt(c, c.z + 0.15)), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, transparent: true, shadowSide: THREE.DoubleSide }));
  add(blind, overhead);
  const lights = rooms.flatMap((r) => r.lights.filter((l) => !l.own));
  const lit = std({ color: "#fff6e6", emissive: WHITE_GLOW, emissiveIntensity: 1.1, roughness: 0.6 });
  add(merged(lights.filter((l) => l.kind === "downlight").map((l) => at(new THREE.CylinderGeometry(0.036, 0.036, 0.004, 20), l.at, l.z - 0.006)), lit, false), overhead);
  add(merged(lights.filter((l) => l.kind === "downlight").map((l) => at(new THREE.TorusGeometry(0.043, 0.007, 8, 24).rotateX(Math.PI / 2), l.at, l.z - 0.004)), std(TONES.trim), false), overhead);
  const pendants = lights.filter((l) => l.kind === "pendant");
  add(merged(pendants.map((l) => at(lathe([[0.2, 0], [0.19, 0.06], [0.14, 0.13], [0.05, 0.18], [0.02, 0.19]], 36), l.at, l.z - (l.drop ?? 0.4))), std({ color: "#ece4d6", emissive: WHITE_GLOW, emissiveIntensity: 0.18, roughness: 0.8, side: THREE.DoubleSide }), false), overhead);
  add(
    merged(
      pendants.flatMap((l) => [
        at(new THREE.CylinderGeometry(0.004, 0.004, (l.drop ?? 0.4) - 0.18, 6), l.at, l.z - ((l.drop ?? 0.4) - 0.18) / 2),
        at(new THREE.CylinderGeometry(0.05, 0.05, 0.025, 20), l.at, l.z - 0.0135),
      ]),
      std(TONES.dark),
      false,
    ),
    overhead,
  );
  return { group, overhead };
}

/** A loose weave, near white so the rug's colour tints it. */
function rugTexture(): THREE.Texture | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  const g = canvas.getContext("2d");
  if (!g) return null;
  g.fillStyle = "#e9e6e0";
  g.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 64; y++)
    for (let x = 0; x < 64; x++) {
      const k = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
      const v = 214 + Math.floor((k - Math.floor(k)) * 38) + ((x + y) % 2 ? 6 : -8);
      g.fillStyle = `rgb(${v},${v},${v - 3})`;
      g.fillRect(x * 4, y * 4 + (x % 2), 4, 3);
    }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  texture.repeat.set(1 / 0.5, 1 / 0.5);
  return texture;
}
