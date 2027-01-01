import { Document, type Material } from "@gltf-transform/core";
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { mergeGeometries, mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { TextureSet } from "./polyhaven";

/**
 * A small kit for modelling furniture in code: soft cushions, boards, legs
 * and turned parts, each covered in a real material (Poly Haven's cloths,
 * woods and stones, evened out and tinted). Units are metres, Y up, the
 * piece's front at +Z and its back at −Z, standing on Y = 0.
 */

/** The parts a material plays. The app recolours a piece by these names (rendering/three/recolour.ts). */
export type Part = "fabric" | "cushion" | "duvet" | "linen" | "wood" | "metal" | "stone" | "ceramic" | "glow" | "leaf" | "dark" | "glass" | "body";

export interface Cover {
  part: Part;
  colour: string;
  /** A Poly Haven texture, or a picture made for the piece ("art:…", see patterns.ts). */
  texture?: string;
  /** How many metres one repeat of the texture covers. */
  size?: number;
  roughness?: number;
  metalness?: number;
  opacity?: number;
}

/** The average brightness (sRGB, 0–1) textures are evened out to, so a tint comes out as asked. */
export const DETAIL_MEAN = 0.9;

const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
export const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

type V3 = [number, number, number];

export class Kit {
  private readonly covers = new Map<string, { cover: Cover; geometries: THREE.BufferGeometry[]; fitted: boolean }>();
  /** Moves everything added while set, for a chair placed round a table. */
  private frame = new THREE.Matrix4();

  /** Runs `make` with everything it adds moved and turned (degrees about the vertical). */
  placed(at: V3, turn: number, make: () => void, scale: V3 = [1, 1, 1]) {
    const was = this.frame.clone();
    this.frame.multiply(new THREE.Matrix4().compose(new THREE.Vector3(...at), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), (turn * Math.PI) / 180), new THREE.Vector3(...scale)));
    make();
    this.frame = was;
  }

  /** Adds a geometry. `fitted` keeps its own UVs (a picture, a rug); otherwise the texture is laid on at its real size. */
  add(geometry: THREE.BufferGeometry, cover: Cover, at: V3 = [0, 0, 0], turn: V3 = [0, 0, 0], fitted = false) {
    const g = geometry.index ? geometry.toNonIndexed() : geometry.clone();
    for (const name of Object.keys(g.attributes)) if (!["position", "normal", "uv"].includes(name)) g.deleteAttribute(name);
    // The texture is laid on before the part is turned, so wood's grain runs along a leg however it leans.
    if (!fitted) layOn(g, cover.size ?? 0.5);
    g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...at), new THREE.Quaternion().setFromEuler(new THREE.Euler(...(turn.map((d) => (d * Math.PI) / 180) as V3))), new THREE.Vector3(1, 1, 1)));
    g.applyMatrix4(this.frame);
    const key = JSON.stringify(cover);
    const known = this.covers.get(key) ?? { cover, geometries: [], fitted };
    known.geometries.push(g);
    this.covers.set(key, known);
  }

  /** A board, slab or block with its edges eased. */
  box(size: V3, cover: Cover, at: V3, turn?: V3, ease = 0.006) {
    const r = Math.min(ease, Math.min(...size) / 2.05);
    this.add(r > 0.002 ? new RoundedBoxGeometry(...size, 1, r) : new THREE.BoxGeometry(...size), cover, at, turn);
  }

  /** A stuffed cushion: rounded all over and fuller in the middle. `puff` is how far its top rises, m. */
  cushion([w, h, d]: V3, cover: Cover, at: V3, turn?: V3, puff = 0.025, corner = 0.06) {
    const r = Math.min(corner, h / 2.1, w / 2.1, d / 2.1);
    const seg = (v: number) => Math.min(12, Math.max(2, Math.round(v / 0.09)));
    const box = new THREE.BoxGeometry(w, h, d, seg(w) + 4, seg(h) + 3, seg(d) + 4);
    const p = box.attributes.position;
    const core = new THREE.Vector3(w / 2 - r, h / 2 - r, d / 2 - r);
    const [v, c] = [new THREE.Vector3(), new THREE.Vector3()];
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      // Sample points gather at the rounded edges.
      for (const a of ["x", "y", "z"] as const) {
        const half = { x: w, y: h, z: d }[a] / 2;
        v[a] = half * Math.sin((v[a] / half) * (Math.PI / 2)) * 0.35 + v[a] * 0.65;
      }
      c.copy(v).clamp(core.clone().negate(), core);
      const away = v.clone().sub(c);
      if (away.lengthSq() > 1e-10) v.copy(c).add(away.setLength(r));
      const [fx, fy, fz] = [1 - ((2 * v.x) / w) ** 2, 1 - ((2 * v.y) / h) ** 2, 1 - ((2 * v.z) / d) ** 2].map((f) => Math.max(0, f));
      const thin = h <= w && h <= d ? "y" : d <= w ? "z" : "x";
      const swell = thin === "y" ? fx * fz : thin === "z" ? fx * fy : fy * fz;
      v[thin] += Math.sign(v[thin]) * puff * Math.sqrt(swell);
      p.setXYZ(i, v.x, v.y, v.z);
    }
    this.add(smooth(box), cover, at, turn);
  }

  /** A round leg, post or tube between two points; `r1` at the first end, `r2` at the other. */
  rod(a: V3, b: V3, r1: number, cover: Cover, r2 = r1, sides = 12) {
    const [p, q] = [new THREE.Vector3(...a), new THREE.Vector3(...b)];
    const way = q.clone().sub(p);
    const g = new THREE.CylinderGeometry(r2, r1, way.length(), sides, 1);
    layOn(g, cover.size ?? 0.5);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), way.normalize()));
    const mid = p.add(q).multiplyScalar(0.5);
    this.add(g, cover, [mid.x, mid.y, mid.z], undefined, true);
  }

  /** A tube bent along a line of points. */
  tube(points: V3[], radius: number, cover: Cover, closed = false, steps = points.length * 6, sides = 8) {
    this.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)), closed), steps, radius, sides, closed), cover);
  }

  /** Something turned on a lathe: [radius, height] from the bottom up. */
  turned(profile: Array<[number, number]>, cover: Cover, at: V3 = [0, 0, 0], turn?: V3, sides = 28, scale: V3 = [1, 1, 1]) {
    const g = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(Math.max(r, 1e-4), y)), sides);
    if (scale.some((s) => s !== 1)) {
      g.scale(...scale);
      g.computeVertexNormals();
    }
    this.add(g, cover, at, turn);
  }

  /** A flat shape with thickness, lying on its back (its outline is in x and z). */
  slab(outline: Array<[number, number]>, thick: number, cover: Cover, at: V3, turn?: V3, bevel = 0.004) {
    const shape = new THREE.Shape(outline.map(([x, z]) => new THREE.Vector2(x, -z)));
    const g = new THREE.ExtrudeGeometry(shape, { depth: thick - 2 * bevel, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 2, curveSegments: 24 });
    this.add(g.translate(0, 0, bevel).rotateX(-Math.PI / 2), cover, at, turn);
  }

  /** The textures its covers ask for. */
  textures(): string[] {
    return [...new Set([...this.covers.values()].flatMap(({ cover }) => cover.texture ?? []))];
  }

  /** The piece as a glTF document, one mesh part per material. */
  document(textures: Map<string, TextureSet>): Document {
    const doc = new Document();
    const buffer = doc.createBuffer();
    const scene = doc.createScene();
    const made = new Map<string, ReturnType<Document["createTexture"]>>();
    const picture = (key: string, image: Uint8Array) => {
      if (!made.has(key)) made.set(key, doc.createTexture(key).setImage(image).setMimeType("image/png"));
      return made.get(key)!;
    };
    for (const { cover, geometries } of this.covers.values()) {
      const merged = mergeVertices(mergeGeometries(geometries)!, 1e-5);
      const material: Material = doc.createMaterial(cover.part).setExtras({ part: cover.part });
      const set = cover.texture ? textures.get(cover.texture) : undefined;
      if (cover.texture && !set) throw new Error(`No texture ${cover.texture}`);
      const mean = set?.evened ? linear(DETAIL_MEAN) : 1;
      const [r, g, b] = rgb(cover.colour).map((v) => Math.min(1, linear(v) / mean));
      material
        .setBaseColorFactor([r, g, b, cover.opacity ?? 1])
        .setRoughnessFactor(cover.roughness ?? 0.85)
        .setMetallicFactor(cover.metalness ?? 0);
      if (cover.opacity !== undefined) material.setAlphaMode("BLEND");
      if (cover.part === "glow") material.setEmissiveFactor([r * 0.75, g * 0.68, b * 0.52]);
      if (set) {
        material.setBaseColorTexture(picture(`${cover.texture}:colour`, set.colour));
        for (const info of [material.getBaseColorTextureInfo()]) info?.setWrapS(10497).setWrapT(10497);
        if (set.normal) material.setNormalTexture(picture(`${cover.texture}:normal`, set.normal)).setNormalScale(0.7);
      }
      const accessor = (array: Float32Array<ArrayBuffer> | Uint32Array<ArrayBuffer>, type: "VEC3" | "VEC2" | "SCALAR") => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
      const prim = doc
        .createPrimitive()
        .setAttribute("POSITION", accessor(Float32Array.from(merged.attributes.position.array), "VEC3"))
        .setAttribute("NORMAL", accessor(Float32Array.from(merged.attributes.normal.array), "VEC3"))
        .setIndices(accessor(Uint32Array.from(merged.index!.array), "SCALAR"))
        .setMaterial(material);
      if (set) prim.setAttribute("TEXCOORD_0", accessor(Float32Array.from(merged.attributes.uv.array), "VEC2"));
      scene.addChild(doc.createNode().setMesh(doc.createMesh().addPrimitive(prim)));
    }
    return doc;
  }
}

/** Gives a geometry smooth normals across its seams. */
export function smooth(g: THREE.BufferGeometry): THREE.BufferGeometry {
  g.deleteAttribute("uv");
  g.deleteAttribute("normal");
  const joined = mergeVertices(g, 1e-5);
  joined.computeVertexNormals();
  joined.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(joined.attributes.position.count * 2), 2));
  return joined;
}

/** Lays a texture on at its real size, from whichever side each face looks; its grain (up the picture) runs along the part's longest side. */
function layOn(g: THREE.BufferGeometry, size: number) {
  g.computeBoundingBox();
  const extent = g.boundingBox!.getSize(new THREE.Vector3()).toArray();
  const along = extent.indexOf(Math.max(...extent));
  const p = g.attributes.position;
  const n = g.attributes.normal;
  const uv = new Float32Array(p.count * 2);
  const flat = !g.index;
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let i = 0; i < p.count; i++) {
    let normal: number[];
    if (flat) {
      const t = i - (i % 3);
      a.fromBufferAttribute(p, t);
      b.fromBufferAttribute(p, t + 1).sub(a);
      c.fromBufferAttribute(p, t + 2).sub(a);
      normal = b.cross(c).toArray();
    } else normal = [n.getX(i), n.getY(i), n.getZ(i)];
    const face = normal.map(Math.abs);
    const axis = face.indexOf(Math.max(...face));
    const others = [0, 1, 2].filter((k) => k !== axis);
    const v = others.includes(along) ? along : others[1];
    const u = others.find((k) => k !== v)!;
    const at = [p.getX(i), p.getY(i), p.getZ(i)];
    uv[i * 2] = at[u] / size;
    uv[i * 2 + 1] = at[v] / size;
  }
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
}
