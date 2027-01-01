import * as THREE from "three";

/**
 * A furniture model in a colour of its own. The library's models each carry
 * one painted texture, so the colour goes on there: the part it covers is
 * picked out by its look (oak is orange and strong, fabric is pale and
 * grey), and keeps its light and dark, so seams, folds and grain still show.
 */

export type RecolourPart = "fabric" | "wood" | "body" | "fronts";

const ramp = (v: number, from: number, to: number) => Math.min(1, Math.max(0, (v - from) / (to - from)));

/** How much a texel (0-255 channels) looks like wood, 0 to 1. */
export function woodness(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b);
  const range = max - Math.min(r, g, b);
  // Wood runs red over green over blue; anything else isn't wood however strong its colour.
  if (!max || r < g || g < b) return 0;
  const hue = (60 * (g - b)) / (range || 1);
  return ramp(range / max, 0.2, 0.36) * (1 - ramp(hue, 46, 56));
}

const light = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** Recolours RGBA texels in place. */
export function recolourPixels(data: Uint8ClampedArray, shade: string, part: RecolourPart): void {
  const target = [1, 3, 5].map((i) => parseInt(shade.slice(i, i + 2), 16));
  const weightOf = (i: number) => {
    if (part === "body") return 1;
    const w = woodness(data[i], data[i + 1], data[i + 2]);
    return part === "wood" ? w : 1 - w;
  };
  let [sum, weight] = [0, 0];
  for (let i = 0; i < data.length; i += 16) {
    const w = weightOf(i);
    sum += w * light(data[i], data[i + 1], data[i + 2]);
    weight += w;
  }
  if (weight < 1) return;
  const usual = Math.max(1, sum / weight);
  for (let i = 0; i < data.length; i += 4) {
    const w = weightOf(i);
    if (w <= 0) continue;
    const k = Math.min(1.3, light(data[i], data[i + 1], data[i + 2]) / usual);
    for (let c = 0; c < 3; c++) data[i + c] = data[i + c] * (1 - w) + target[c] * k * w;
  }
}

/** Which of a model's materials each kind of colour covers, for models made of separate materials. */
const COVERS: Record<RecolourPart, readonly string[]> = {
  fabric: ["fabric", "cushion", "duvet"],
  wood: ["wood"],
  body: ["body"],
  fronts: ["body", "wood"],
};
/** Whether a model says what its materials are, so a colour goes on the right ones rather than being picked out of a picture. */
export const covered = (material: THREE.Material, part: RecolourPart, parts: ReadonlySet<string>): boolean => {
  const own = material.userData.part as string | undefined;
  // Doors are a painted body where there is one, else wood.
  const wanted = COVERS[part].filter((p) => parts.has(p));
  return !!own && (part === "fronts" ? wanted[0] === own : wanted.includes(own));
};

const made = new Map<string, THREE.Material>();

/** A shared copy of a model's material in the shade; the material itself where it can't be recoloured. */
export function recoloured(material: THREE.Material, shade: string, part: RecolourPart): THREE.Material {
  const key = `${material.uuid}/${shade}/${part}`;
  const known = made.get(key);
  if (known) return known;
  const map = (material as THREE.MeshStandardMaterial).map;
  const image = map?.image as (CanvasImageSource & { width: number; height: number }) | undefined;
  if (!map && material.userData.part) {
    const plain = material.clone() as THREE.MeshStandardMaterial;
    plain.color.set(shade);
    plain.userData.sharedAsset = true;
    made.set(key, plain);
    return plain;
  }
  if (!map || !image?.width || typeof document === "undefined") return material;
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const g = canvas.getContext("2d", { willReadFrequently: true });
  if (!g) return material;
  g.drawImage(image, 0, 0);
  const pixels = g.getImageData(0, 0, canvas.width, canvas.height);
  recolourPixels(pixels.data, shade, part);
  g.putImageData(pixels, 0, 0);
  const copy = material.clone() as THREE.MeshStandardMaterial;
  copy.map = map.clone();
  copy.map.source = new THREE.Source(canvas);
  copy.map.needsUpdate = true;
  // A tint over the picture would tint the new colour too.
  if (material.userData.part) copy.color.set("#ffffff");
  copy.userData.sharedAsset = true;
  made.set(key, copy);
  return copy;
}
