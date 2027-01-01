import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import sharp from "sharp";
import { CACHE } from "../config";
import { DETAIL_MEAN } from "./kit";
import { pattern } from "./patterns";

/**
 * Models and textures from Poly Haven (polyhaven.com), all CC0: free to use
 * and share, in anything, with no credit needed. Files are fetched once into
 * .assets-cache/polyhaven and checked against the site's own checksums.
 */

export const LICENCE = "CC0 1.0 (Poly Haven)";
const DIR = join(CACHE, "polyhaven");
const AGENT = { headers: { "user-agent": "furniture-asset-build" } };

async function fetched(url: string, file: string, md5?: string): Promise<Buffer> {
  if (existsSync(file)) return readFileSync(file);
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(url, AGENT);
      if (!response.ok) throw new Error(`${response.status} for ${url}`);
      const data = Buffer.from(await response.arrayBuffer());
      if (md5 && createHash("md5").update(data).digest("hex") !== md5) throw new Error(`${url} arrived damaged`);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, data);
      return data;
    } catch (error) {
      if (attempt >= 3) throw error;
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    }
  }
}

interface RemoteFile {
  url: string;
  md5: string;
  include?: Record<string, RemoteFile>;
}
const filesOf = async (id: string) => JSON.parse((await fetched(`https://api.polyhaven.com/files/${id}`, join(DIR, "index", `${id}.json`))).toString()) as Record<string, Record<string, Record<string, RemoteFile>>>;

/** Downloads a model and returns the path of its .gltf. */
export async function polyhavenModel(id: string): Promise<string> {
  const { gltf } = (await filesOf(id)).gltf["1k"];
  const dir = join(DIR, "models", id);
  const file = join(dir, `${id}.gltf`);
  await Promise.all([fetched(gltf.url, file, gltf.md5), ...Object.entries(gltf.include ?? {}).map(([name, f]) => {
    if (name.includes("..") || name.startsWith("/")) throw new Error(`Odd file name in ${id}: ${name}`);
    return fetched(f.url, join(dir, name), f.md5);
  })]);
  return file;
}

export interface TextureSet {
  colour: Uint8Array;
  normal?: Uint8Array;
  /** Whether it was evened out to be tinted; pictures keep their own colours. */
  evened: boolean;
}

const RELIEF = /boucle|teddy|corduroy|linen|velvet|leather|fleece|hessian|herringbone|wool|knit|terry|waffle/;

/** A texture ready to tint: 512 px, its colour taken out and its brightness evened, keeping weave and grain. */
export async function textureSet(name: string): Promise<TextureSet> {
  if (name.startsWith("art:")) return { colour: await pattern(name.slice(4)), evened: false };
  const files = await filesOf(name);
  const pick = (map: string) => files[map]?.["1k"]?.jpg ?? files[map]?.["1k"]?.png;
  const read = async (f: RemoteFile, as: string) => fetched(f.url, join(DIR, "textures", name, `${as}.jpg`), f.md5);
  const diffuse = pick("Diffuse") ?? pick("diffuse") ?? pick("col_01") ?? pick("coll1") ?? pick("col1");
  if (!diffuse) throw new Error(`${name} has no colour picture: ${Object.keys(files).join(", ")}`);
  const { data, info } = await sharp(await read(diffuse, "colour")).resize(512, 512).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const mean = [0, 0, 0];
  for (let i = 0; i < data.length; i++) mean[i % 3] += data[i];
  const per = mean.map((m) => m / (data.length / 3));
  const out = Buffer.alloc(data.length);
  // Dark textures would come out harsh once brightened, so their contrast is softened.
  const soft = Math.min(1, Math.max(0.45, (per[0] + per[1] + per[2]) / 3 / 150));
  for (let i = 0; i < data.length; i++) {
    const detail = (data[i] / per[i % 3] - 1) * soft + 1;
    out[i] = Math.min(255, Math.max(0, Math.round(detail * DETAIL_MEAN * 255)));
  }
  const colour = await sharp(out, { raw: { width: info.width, height: info.height, channels: 3 } }).png().toBuffer();
  const relief = RELIEF.test(name) ? pick("nor_gl") : undefined;
  return { colour, evened: true, ...(relief ? { normal: await sharp(await read(relief, "normal")).resize(256, 256).png().toBuffer() } : {}) };
}
