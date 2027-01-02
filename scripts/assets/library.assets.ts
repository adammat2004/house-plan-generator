import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { Document, Mesh } from "@gltf-transform/core";
import { clearNodeTransform, dedup, flatten, join as joinMeshes, meshopt, prune, simplify, textureCompress, transformMesh, weld } from "@gltf-transform/functions";
import { MeshoptEncoder, MeshoptSimplifier } from "meshoptimizer";
import sharp from "sharp";
import { it } from "vitest";
import { FURNITURE_DESIGNS, type FurnitureDesign } from "@/domain/furniture/designs";
import type { FurnitureLibrary } from "@/editor/rendering/assets/manifest";
import furnitureAssets from "@/editor/rendering/assets/furnitureAssets.json";
import { createBaker, type Baker } from "./bake";
import { SPRITE, triangleBudget } from "./config";
import { Kit } from "./library/kit";
import { PIECES, type Piece } from "./library/pieces";
import { LICENCE, polyhavenModel, textureSet, type TextureSet } from "./library/polyhaven";
import { bounds, collectPoints, gltfIO, placeMatrix, triangleCount } from "./normalise";

/**
 * `npm run assets:library`: makes every design in src/domain/furniture/
 * designs.ts (ADR 0038), with its plan picture and the picker's thumbnail,
 * into public/assets/library, and writes the list the app reads. Free: it
 * only fetches CC0 files from Poly Haven. LIBRARY_ONLY=bed,rug makes only
 * the designs whose id contains one of those words again and keeps the rest;
 * LIBRARY_KEEP=1 makes the contact sheets but leaves the app's files alone.
 */

const OUT = "public/assets/library";
const MANIFEST = "src/editor/rendering/assets/furnitureLibrary.json";
const SHEETS = "test-results/library";
/** Kinds whose given height is of the main part (a mattress, a table), so what stands above it keeps its own. */
const OWN_HEIGHT = /^(bed_|dining_set|desk|tv_unit|basin|double_basin|bath$|freestanding_bath|shower)/;

const round = (v: number) => Math.round(v * 1000) / 1000;

/** Works a roughness and metalness picture out as one figure for each. */
async function plain(doc: Document) {
  for (const material of doc.getRoot().listMaterials()) {
    const image = material.getMetallicRoughnessTexture()?.getImage();
    if (image) {
      const { channels } = await sharp(Buffer.from(image)).stats();
      material.setRoughnessFactor(Math.max(0.2, material.getRoughnessFactor() * ((channels[1] ?? channels[0]).mean / 255)));
      material.setMetallicFactor(channels[2] ? material.getMetallicFactor() * (channels[2].mean / 255) : 0);
    }
    material.setMetallicRoughnessTexture(null).setOcclusionTexture(null);
    if (material.getAlphaMode() === "BLEND" && material.getBaseColorTexture()) material.setAlphaMode("MASK").setAlphaCutoff(0.4);
  }
}

async function source(design: FurnitureDesign, piece: Exclude<Piece, { made: string }>): Promise<Document> {
  const io = await gltfIO();
  if ("polyhaven" in piece) {
    const doc = await io.read(await polyhavenModel(piece.polyhaven));
    for (const a of doc.getRoot().listAnimations()) a.dispose();
    for (const s of doc.getRoot().listSkins()) s.dispose();
    await plain(doc);
    const materials = doc.getRoot().listMaterials();
    for (const m of materials) {
      const name = m.getName().toLowerCase();
      const part = /glass|globe|mirror/.test(name) ? "glass" : /cushion|fabric|leather|seat|cloth|pillow/.test(name) ? "fabric" : /metal|brass|steel|iron|frame/.test(name) ? "metal" : /leaf|leaves|plant/.test(name) ? "leaf" : /pot|ceramic/.test(name) ? "ceramic" : materials.length === 1 ? (piece.part ?? "wood") : /wood/.test(name) ? "wood" : (piece.part ?? "wood");
      m.setExtras({ part, painted: true });
    }
    return doc;
  }
  const kit = new Kit();
  piece.make(kit);
  const textures = new Map<string, TextureSet>();
  for (const name of kit.textures()) textures.set(name, await textureSet(name));
  return kit.document(textures);
}

/** Highest point of the piece at its middle, m: where something put on it rests. */
function surface(doc: Document): number {
  let top = 0;
  const e: number[][] = [[], [], []];
  for (const node of doc.getRoot().listNodes()) for (const prim of node.getMesh()?.listPrimitives() ?? []) {
    // Published models are packed into small numbers, which their nodes scale back up.
    const m = node.getWorldMatrix();
    const [p, index] = [prim.getAttribute("POSITION")!, prim.getIndices()];
    const n = index ? index.getCount() : p.getCount();
    for (let i = 0; i < n; i += 3) {
      for (let c = 0; c < 3; c++) p.getElement(index ? index.getScalar(i + c) : i + c, e[c]);
      const [a, b, c] = e.map(([x, y, z]) => [0, 1, 2].map((k) => m[k] * x + m[4 + k] * y + m[8 + k] * z + m[12 + k]));
      const [x, z] = [0.013, 0.011];
      const area = (b[0] - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (b[2] - a[2]);
      if (Math.abs(area) < 1e-12) continue;
      const u = ((b[0] - x) * (c[2] - z) - (c[0] - x) * (b[2] - z)) / area;
      const v = ((c[0] - x) * (a[2] - z) - (a[0] - x) * (c[2] - z)) / area;
      if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) continue;
      top = Math.max(top, u * a[1] + v * b[1] + (1 - u - v) * c[1]);
    }
  }
  return top;
}

async function build(design: FurnitureDesign, piece: Exclude<Piece, { made: string }>) {
  const io = await gltfIO();
  const doc = await source(design, piece);
  await doc.transform(flatten());
  for (const node of doc.getRoot().listNodes()) if (node.getMesh()) clearNodeTransform(node);
  const turn = (("turns" in piece && piece.turns) || 0) * (Math.PI / 2);
  // Every point, so nothing pokes out of its box.
  const at = bounds(rotated(collectPoints(doc, Infinity), turn));
  const [w, d, h] = design.size;
  const scale: [number, number, number] = [w / at.size[0], OWN_HEIGHT.test(design.kind) ? 1 : h / at.size[1], d / at.size[2]];
  const matrix = placeMatrix(turn, [-(at.min[0] + at.max[0]) / 2, -at.min[1], -(at.min[2] + at.max[2]) / 2], scale);
  const done = new Set<Mesh>();
  for (const mesh of doc.getRoot().listMeshes()) if (!done.has(mesh)) {
    transformMesh(mesh, matrix as Parameters<typeof transformMesh>[1]);
    done.add(mesh);
  }
  await doc.transform(weld(), dedup(), joinMeshes(), prune());
  const budget = ("tris" in piece && piece.tris) || Math.min(15_000, triangleBudget(design.kind) * 1.4);
  const before = triangleCount(doc);
  if ("polyhaven" in piece && before > budget) await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio: budget / before, error: 0.02 }));
  const rest = surface(doc);
  const small = Math.max(w, d, h) < 0.6;
  const px = "polyhaven" in piece ? (small ? 256 : 512) : 512;
  if ("polyhaven" in piece) for (const m of doc.getRoot().listMaterials()) if (small || !m.getBaseColorTexture()) m.setNormalTexture(null);
  await doc.transform(
    prune(),
    textureCompress({ encoder: sharp, targetFormat: "webp", resize: [px, px], quality: 78 }),
    meshopt({ encoder: MeshoptEncoder, level: "high" }),
  );
  return { glb: await io.writeBinary(doc), dims: [w, d, at.size[1] * scale[1]] as [number, number, number], scale, tris: triangleCount(doc), rest };
}

function rotated(points: Float64Array, angle: number): Float64Array {
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  for (let i = 0; i < points.length; i += 3) [points[i], points[i + 2]] = [c * points[i] + s * points[i + 2], -s * points[i] + c * points[i + 2]];
  return points;
}

const short = (b: Uint8Array) => createHash("sha256").update(b).digest("hex").slice(0, 8);

/** Contact sheets of thumbnails, for looking a whole run over. */
async function sheets(made: Array<{ id: string; preview: Buffer }>) {
  mkdirSync(SHEETS, { recursive: true });
  for (const f of readdirSync(SHEETS)) rmSync(join(SHEETS, f));
  const [cols, rows, W, H] = [8, 5, 230, 190];
  for (let page = 0; page * cols * rows < made.length; page++) {
    const parts: Array<{ input: Buffer; left: number; top: number }> = [];
    for (const [i, { id, preview }] of made.slice(page * cols * rows, (page + 1) * cols * rows).entries()) {
      const [left, top] = [(i % cols) * W, Math.floor(i / cols) * H];
      parts.push({ input: await sharp(preview).resize(W, H - 18, { fit: "contain", background: "#eceae6" }).flatten({ background: "#eceae6" }).png().toBuffer(), left, top });
      parts.push({ input: Buffer.from(`<svg width="${W}" height="18"><text x="4" y="13" font-size="12" font-family="sans-serif">${id}</text></svg>`), left, top: top + H - 18 });
    }
    await sharp({ create: { width: cols * W, height: rows * H, channels: 3, background: "#fff" } }).composite(parts).jpeg({ quality: 82 }).toFile(join(SHEETS, `sheet-${page + 1}.jpg`));
  }
}

it("makes the furniture library", async () => {
  const only = process.env.LIBRARY_ONLY?.split(",");
  const dry = process.env.LIBRARY_KEEP === "1";
  const wanted = FURNITURE_DESIGNS.filter((d) => !only || only.some((o) => d.id.includes(o)));
  for (const { id } of FURNITURE_DESIGNS) if (!PIECES[id]) throw new Error(`Nothing says how to make ${id}`);
  const entries: FurnitureLibrary["entries"] = [];
  const looks: Array<{ id: string; preview: Buffer }> = [];
  const files = new Map<string, Uint8Array>();
  const one = async (design: FurnitureDesign, baker: Baker) => {
      const piece = PIECES[design.id];
      if ("made" in piece) {
        const old = furnitureAssets.entries.find((e) => e.kind === piece.made)!;
        const glb = readFileSync(join("public", old.glb));
        const { thumb } = await baker.bake(glb, { width: old.dims[0], depth: old.dims[1], height: old.dims[2] }, false);
        const thumbName = `${design.id}.${short(thumb)}.t.webp`;
        files.set(thumbName, thumb);
        looks.push({ id: design.id, preview: thumb });
        const doc = await (await gltfIO()).readBinary(glb);
        await doc.transform(flatten());
        entries.push({ design: design.id, glb: old.glb, sprite: old.sprite, thumb: `/assets/library/${thumbName}`, dims: old.dims as [number, number, number], size: [...design.size], surface: round(surface(doc) || old.dims[2]), tris: old.tris, bytes: old.bytes, licence: old.licence, source: "furnitureAssets.json" });
        return;
      }
      let built;
      try {
        built = await build(design, piece);
      } catch (error) {
        throw new Error(`${design.id}: ${(error as Error).message}`, { cause: error });
      }
      const { glb, dims, scale, tris, rest } = built;
      const { sprite, thumb, size } = await baker.bake(glb, { width: dims[0], depth: dims[1], height: dims[2] }, false);
      const names = { glb: `${design.id}.${short(glb)}.glb`, sprite: `${design.id}.${short(sprite)}.webp`, thumb: `${design.id}.${short(thumb)}.t.webp` };
      files.set(names.glb, glb).set(names.sprite, sprite).set(names.thumb, thumb);
      looks.push({ id: design.id, preview: thumb });
      const even = Math.cbrt(scale[0] * scale[1] * scale[2]);
      const off = scale.map((s) => s / even);
      const note = off.some((s) => Math.abs(s - 1) > 0.12) ? `  stretched ${scale.map((s) => s.toFixed(2)).join(" × ")}` : "";
      process.stdout.write(`${design.id}  ${tris} tris  ${Math.round(glb.byteLength / 1024)} KB  rests at ${rest.toFixed(2)}${note}\n`);
      entries.push({
        design: design.id,
        glb: `/assets/library/${names.glb}`,
        sprite: { url: `/assets/library/${names.sprite}`, width: size[0], height: size[1], pxPerM: SPRITE.pxPerM, marginM: SPRITE.marginM },
        thumb: `/assets/library/${names.thumb}`,
        dims: dims.map(round) as [number, number, number],
        size: [...design.size],
        surface: round(rest),
        tris,
        bytes: glb.byteLength,
        licence: "polyhaven" in piece ? LICENCE : `Modelled for this app; textures ${LICENCE}`,
        source: "polyhaven" in piece ? `https://polyhaven.com/a/${piece.polyhaven}` : "scripts/assets/library",
      });
  };
  // Four at a time, each with a browser of its own.
  const queue = [...wanted];
  await Promise.all(Array.from({ length: Math.min(4, wanted.length) }, async () => {
    const baker = await createBaker();
    try {
      for (let next = queue.shift(); next; next = queue.shift()) await one(next, baker);
    } finally {
      await baker.close();
    }
  }));
  const place = new Map(FURNITURE_DESIGNS.map((d, i) => [d.id, i]));
  entries.sort((a, b) => place.get(a.design)! - place.get(b.design)!);
  looks.sort((a, b) => place.get(a.id)! - place.get(b.id)!);
  await sheets(looks);
  const total = [...files.values()].reduce((s, f) => s + f.byteLength, 0);
  process.stdout.write(`${entries.length} designs, ${(total / 1048576).toFixed(1)} MB. Sheets in ${SHEETS}.\n`);
  if (dry) return;
  mkdirSync(OUT, { recursive: true });
  if (only) {
    const made = new Set(entries.map((e) => e.design));
    const before = JSON.parse(readFileSync(MANIFEST, "utf8")) as FurnitureLibrary;
    entries.push(...before.entries.filter((e) => place.has(e.design) && !made.has(e.design)));
    entries.sort((a, b) => place.get(a.design)! - place.get(b.design)!);
  }
  const listed = new Set(entries.flatMap((e) => [e.glb, e.sprite.url, e.thumb]).map((url) => basename(url)));
  for (const f of readdirSync(OUT)) if (!listed.has(f)) rmSync(join(OUT, f));
  for (const [name, data] of files) if (!existsSync(join(OUT, name))) writeFileSync(join(OUT, name), data);
  mkdirSync(dirname(MANIFEST), { recursive: true });
  const library: FurnitureLibrary = { version: 1, entries };
  writeFileSync(MANIFEST, `${JSON.stringify(library)}\n`);
});
