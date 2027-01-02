import { DEFAULT_INTERIOR_STYLE } from "@/domain/design/renderRequest";
import type { Furniture, FurnitureKind } from "@/domain/plan/types";
import type { InteriorStyle } from "@/domain/project/schema";
import { FURNITURE_CATALOG, keepsOwnSize, mountOf } from "@/domain/furniture/catalog";
import { designById, designKind, designsFor, pictureFor, usualDesign, type FurnitureDesign } from "@/domain/furniture/designs";
import { supportOf, wallFoot } from "@/domain/furniture/mounts";
import data from "./furnitureAssets.json";
import libraryData from "./furnitureLibrary.json";

/**
 * The furniture asset library (ADR 0012): for each kind and interior style, a
 * 3D model and the picture of it seen from above, made by `npm run
 * assets:build` and listed here by `npm run assets:publish`. Pure lookups;
 * the 3D and plan renderers load the files.
 */

export interface FurnitureAsset {
  kind: FurnitureKind;
  /** An interior style, or "any" for pieces that look the same in every style. */
  style: InteriorStyle | "any";
  glb: string;
  /** Seen from straight above, back at the top, with `marginM` of shadow round the piece at `pxPerM`. */
  sprite: { url: string; width: number; height: number; pxPerM: number; marginM: number };
  /** The model's size, m: width (X), depth (Z), height (Y). A bed is taller than the catalog says: its headboard. */
  dims: [number, number, number];
  /** The catalog size the model was made for, m: width, depth, height. Items are scaled from this. */
  catalog: [number, number, number];
  tris: number;
  bytes: number;
  vendor: string;
  licence: string;
  sourceHash: string;
  /** For one from the library of designs: which, and how high its middle is, where something put on it rests, m. */
  design?: string;
  surface?: number;
}

export interface FurnitureAssetManifest {
  version: 1;
  entries: FurnitureAsset[];
}

/** The library of designs (ADR 0038), made by `npm run assets:library`. */
export interface FurnitureLibrary {
  version: 1;
  entries: Array<{
    /** Which design it is (domain/furniture/designs.ts). */
    design: string;
    glb: string;
    sprite: FurnitureAsset["sprite"];
    /** A small picture of it on nothing, for pickers. */
    thumb: string;
    dims: [number, number, number];
    /** The size it was made for, m: width, depth, height. */
    size: [number, number, number];
    /** How high its middle is, m: where something put on it rests. */
    surface: number;
    tris: number;
    bytes: number;
    licence: string;
    source: string;
  }>;
}

const manifest = data as FurnitureAssetManifest;
const byKey = new Map(manifest.entries.map((e) => [`${e.style}/${e.kind}`, e]));
export const furnitureLibrary = (libraryData as unknown as FurnitureLibrary).entries;

const byDesign = new Map(
  furnitureLibrary.flatMap(({ design, glb, sprite, dims, size, surface, tris, bytes, licence, source }) => {
    const known = designById(design);
    const asset = known && { kind: known.kind, style: "any" as const, glb, sprite, dims, catalog: size, tris, bytes, vendor: source, licence, sourceHash: "", design, surface };
    return asset ? [[design, asset] as const] : [];
  }),
);
const thumbs = new Map(furnitureLibrary.map((e) => [e.design, e.thumb]));
/** A small picture of a design, for pickers. */
export const designThumb = (design: string | undefined): string | null => (design && thumbs.get(design)) || null;

/** How far an item may be resized before the model would look stretched; past that it's drawn in code. */
export const STRETCH_RANGE = [0.7, 1.4] as const;

/** The asset for a kind in a style: the design picked or that style's usual one, else one made before there were designs. */
export function assetFor(kind: FurnitureKind, style: InteriorStyle | undefined, design?: string): FurnitureAsset | null {
  const own = designById(design);
  const shown = own?.kind === designKind(kind) ? own : usualDesign(kind, style ?? DEFAULT_INTERIOR_STYLE);
  return (shown && byDesign.get(shown.id)) ?? byKey.get(`${style ?? DEFAULT_INTERIOR_STYLE}/${kind}`) ?? byKey.get(`any/${kind}`) ?? byKey.get(`${DEFAULT_INTERIOR_STYLE}/${kind}`) ?? null;
}

type Sized = Pick<Furniture, "width" | "depth" | "height"> & Partial<Pick<Furniture, "kind" | "design">>;

/** How many of a model stand side by side to make up a piece: a long wardrobe is several. */
export const assetCount = (item: Sized, asset: FurnitureAsset): number => (item.kind === "wardrobe" && asset.design ? Math.max(1, Math.round(item.width / asset.catalog[0])) : 1);

/** How much an item is scaled from the model along its width, height and depth. */
export function assetScale(item: Sized, asset: FurnitureAsset): [number, number, number] {
  const [, d, h] = asset.catalog;
  const w = asset.catalog[0] * assetCount(item, asset);
  if (!asset.design || !item.kind || item.design === asset.design) return [item.width / w, item.height / h, item.depth / d];
  // With no design picked, the item's size says how big a piece it is, not how tall this style's one stands.
  const usual = FURNITURE_CATALOG[item.kind];
  const tall = item.height / usual.height;
  if (keepsOwnSize(item.kind)) {
    const k = item.width / usual.width;
    return [k, k * tall, k];
  }
  // A tall picture is no taller than a square one as wide would be, or it would run into the ceiling.
  if (item.kind === "wall_art") {
    const k = item.width / Math.max(w, h);
    return [k, k * tall, k];
  }
  // A mirror fills the width it's given, and is as tall as it's wide.
  if (mountOf(item.kind) === "wall") return [item.width / w, (item.width / w) * tall, item.width / w];
  return [item.width / w, tall, item.depth / d];
}

function fits(item: Furniture, asset: FurnitureAsset): number {
  const scale = assetScale(item, asset);
  if (asset.design && item.design !== asset.design && (keepsOwnSize(item.kind) || mountOf(item.kind) === "wall")) return 0;
  const [lo, hi] = STRETCH_RANGE;
  return Math.max(...scale.map((s) => (s >= lo && s <= hi ? 0 : Math.abs(Math.log(s)))));
}

/** The asset to draw an item with, or null when there's none or the item is resized too far for it. */
export function assetForItem(item: Furniture, style: InteriorStyle | undefined): FurnitureAsset | null {
  // Every picture in the house following the one style needn't be the same picture.
  const picture = item.kind === "wall_art" && !designById(item.design) ? byDesign.get(pictureFor(item.id, style ?? DEFAULT_INTERIOR_STYLE)?.id ?? "") : undefined;
  const asset = picture ?? assetFor(item.kind, style, item.design);
  if (!asset) return null;
  if (!fits(item, asset)) return asset;
  if (item.design && item.design === asset.design) return null;
  // A size the usual one can't take: another design of the same style may.
  const others = designsFor(item.kind, style ?? DEFAULT_INTERIOR_STYLE).filter((d: FurnitureDesign) => d.styles.includes(style ?? DEFAULT_INTERIOR_STYLE));
  for (const d of others) {
    const other = byDesign.get(d.id);
    if (other && !fits(item, other)) return other;
  }
  return null;
}

/** How tall an item is drawn, and how high something standing on it rests, m. */
export function standingHeights(item: Furniture, style: InteriorStyle | undefined): { height: number; surface: number } {
  const asset = assetForItem(item, style);
  if (!asset?.design) return { height: item.height, surface: item.height };
  const [, k] = assetScale(item, asset);
  return { height: asset.dims[2] * k, surface: (asset.surface ?? asset.dims[2]) * k };
}

/** A light hanging where people walk keeps this much clear under it, m. */
const HEADROOM = 2;

/** Lights so slim that they can hang close to the ceiling and still be seen whole. */
const SLIM: ReadonlySet<string> = new Set(["pendant-ring", "pendant-linear"]);

/** How high an item's foot is above its floor: on the wall, on what's under it, or down from the ceiling. */
export function footOf(item: Furniture, all: Iterable<Furniture>, ceiling: number, style: (item: Furniture) => InteriorStyle | undefined): number {
  switch (mountOf(item.kind)) {
    case "wall":
      return wallFoot(item);
    case "top": {
      const on = supportOf(all, item);
      return on ? standingHeights(on, style(on)).surface : 0;
    }
    case "ceiling": {
      if (!supportOf(all, item) && SLIM.has(assetForItem(item, style(item))?.design ?? "")) return ceiling - 0.24;
      const foot = ceiling - standingHeights(item, style(item)).height;
      return supportOf(all, item) ? Math.max(foot, 1.35) : Math.max(foot, Math.min(HEADROOM, ceiling - 0.25));
    }
    case "rug":
      // On top of the floor's finish, as the rooms' own rugs are.
      return 0.041;
    default:
      return 0;
  }
}

export const furnitureAssets = manifest.entries;
