import * as THREE from "three";
import { mountOf } from "@/domain/furniture/catalog";
import { toPlan } from "@/domain/furniture/geometry";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { DEFAULT_INTERIOR_STYLE } from "@/domain/design/renderRequest";
import { isSanitary, METAL_LOOK, metalIn } from "@/domain/interior/fittings";
import type { Furniture, RoomFittings } from "@/domain/plan/types";
import { styleOfItem, type StyleArg, type StyleOf } from "@/domain/interior/itemStyles";
import type { InteriorStyle } from "@/domain/project/schema";
import { assetCount, assetForItem, assetScale, type FurnitureAsset } from "../assets/manifest";
import { COLOURED_PART } from "@/domain/furniture/catalog";
import { FURNITURE_COLOUR_SWATCH } from "@/domain/interior/furnitureColours";
import type { FurniturePlacement } from "./houseModel";
import { covered, recoloured } from "./recolour";

/**
 * Furniture models from the asset library (ADR 0012), loaded once and
 * shared: every sofa in every scene is a copy of one loaded template whose
 * geometry and materials are marked `sharedAsset`, so clearing a scene
 * doesn't free them. Until a model has loaded, or where there's none, the
 * piece is drawn from boxes as before.
 */

export interface FurnitureModels {
  /** A placed copy of the item's model, or null to draw it from boxes. */
  instance(item: Furniture, style: InteriorStyle | undefined, metal?: RoomFittings["metal"]): THREE.Object3D | null;
}

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const templates = new Map<string, THREE.Object3D>();
const loading = new Map<string, Promise<void>>();
/** Models that have loaded or failed. */
const settled = new Set<string>();
const listeners = new Set<() => void>();
let generation = 0;

function markShared(root: THREE.Object3D) {
  root.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.castShadow = true;
      o.receiveShadow = true;
      o.userData.sharedAsset = true;
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) m.userData.sharedAsset = true;
    }
  });
}

/** Puts right what a model came with: the bath's wood finish runs down inside it, and the bedside table has a bare patch by its drawer. */
function tidy(asset: FurnitureAsset, root: THREE.Object3D) {
  if (asset.design && asset.design !== "bedside-original") return;
  if (asset.kind !== "bath" && asset.kind !== "bedside_table") return;
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || Array.isArray(o.material)) return;
    if (asset.kind === "bedside_table") return patchWood(o.material as THREE.MeshStandardMaterial);
    // White enamel, and whatever stands above the rim is the tap.
    const geometry = (o.geometry as THREE.BufferGeometry).toNonIndexed();
    const at = geometry.attributes.position;
    const p = new THREE.Vector3();
    const [enamel, tap]: [number[], number[]] = [[], []];
    for (let i = 0; i < at.count; i += 3) {
      let y = 0;
      for (let k = 0; k < 3; k++) y += p.fromBufferAttribute(at, i + k).applyMatrix4(o.matrixWorld).y / 3;
      (y > BATH_RIM ? tap : enamel).push(i, i + 1, i + 2);
    }
    geometry.setIndex([...enamel, ...tap]);
    geometry.addGroup(0, enamel.length, 0);
    geometry.addGroup(enamel.length, tap.length, 1);
    o.geometry.dispose();
    o.geometry = geometry;
    o.material = [new THREE.MeshStandardMaterial({ color: "#f4f3ef", roughness: 0.16 }), new THREE.MeshStandardMaterial({ color: "#b9b5ac", roughness: 0.25, metalness: 0.9 })];
  });
}

/** Height of the bath model's rim, m. */
const BATH_RIM = 0.392;

/** Gives pale grey patches of a wooden model's picture the wood's own colour. */
function patchWood(material: THREE.MeshStandardMaterial) {
  const image = material.map?.image as CanvasImageSource & { width: number; height: number };
  const canvas = typeof document === "undefined" || !image ? null : document.createElement("canvas");
  const g = canvas?.getContext("2d");
  if (!canvas || !g) return;
  [canvas.width, canvas.height] = [image.width, image.height];
  g.drawImage(image, 0, 0);
  const picture = g.getImageData(0, 0, canvas.width, canvas.height);
  const { data } = picture;
  const wood = [0, 0, 0, 0];
  const pale = (i: number) => Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]) < 28 && data[i] > 110;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] - data[i + 2] < 40) continue;
    for (let k = 0; k < 3; k++) wood[k] += data[i + k];
    wood[3]++;
  }
  if (!wood[3]) return;
  for (let i = 0; i < data.length; i += 4) if (pale(i)) for (let k = 0; k < 3; k++) data[i + k] = wood[k] / wood[3];
  g.putImageData(picture, 0, 0);
  const map = material.map!.clone();
  map.image = canvas;
  map.needsUpdate = true;
  material.map = map;
}

function load(asset: FurnitureAsset): Promise<void> {
  let pending = loading.get(asset.glb);
  if (!pending) {
    pending = loader
      .loadAsync(asset.glb)
      .then((gltf) => {
        tidy(asset, gltf.scene);
        markShared(gltf.scene);
        templates.set(asset.glb, gltf.scene);
        generation++;
      })
      // A model that won't load leaves the piece drawn from boxes.
      .catch(() => undefined)
      .then(() => {
        settled.add(asset.glb);
        for (const fn of listeners) fn();
      });
    loading.set(asset.glb, pending);
  }
  return pending;
}

/** Loads the models a set of furniture needs, in a style. Resolves when all have loaded or failed; never rejects. */
export function ensureFurnitureModels(items: Iterable<Furniture>, style: StyleArg): Promise<void> {
  const wanted = new Map<string, FurnitureAsset>();
  for (const item of items) {
    const asset = assetForItem(item, styleOfItem(style, item));
    if (asset && !templates.has(asset.glb)) wanted.set(asset.glb, asset);
  }
  return Promise.all([...wanted.values()].map(load)).then(() => undefined);
}

/** Whether every model a set of furniture needs has loaded (or failed, and will stay boxes). */
export function furnitureModelsReady(items: Iterable<Furniture>, style: StyleArg): boolean {
  for (const item of items) {
    const asset = assetForItem(item, styleOfItem(style, item));
    if (asset && !settled.has(asset.glb)) return false;
  }
  return true;
}

/** Changes each time a model finishes loading, so scenes built with box stand-ins know to rebuild. */
export const furnitureModelsGeneration = () => generation;

export function onFurnitureModelsLoaded(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** The pieces of a plan's furniture, for loading their models. */
export const placedItems = (placements: FurniturePlacement[] | undefined) => (placements ?? []).map((p) => p.item);

const metals = new Map<string, THREE.Material>();
/** A model's material in a room's metal, where it's metal; shared by every piece made of it. */
function inMetal(material: THREE.Material, metal: NonNullable<RoomFittings["metal"]>): THREE.Material {
  if (material.userData.part !== "metal" || material.userData.painted) return material;
  const key = `${material.uuid}/${metal}`;
  if (!metals.has(key)) {
    const { shade, roughness, metalness } = METAL_LOOK[metal];
    const copy = material.clone() as THREE.MeshStandardMaterial;
    copy.color.set(shade);
    Object.assign(copy, { roughness, metalness });
    copy.userData.sharedAsset = true;
    metals.set(key, copy);
  }
  return metals.get(key)!;
}

/** The library as `buildHouse` uses it: a copy of a loaded model, scaled and turned like the item. */
export const furnitureModels: FurnitureModels = {
  instance(item, style, metal) {
    const asset = assetForItem(item, styleOfItem(style, item));
    const template = asset && templates.get(asset.glb);
    if (!asset || !template) return null;
    const copy = template.clone(true);
    const part = item.colour && COLOURED_PART[item.kind];
    if (item.colour && part) {
      const { shade } = FURNITURE_COLOUR_SWATCH[item.colour];
      const parts = new Set<string>();
      const each = (fn: (mesh: THREE.Mesh) => void) => copy.traverse((o) => o instanceof THREE.Mesh && fn(o));
      each((o) => [o.material].flat().forEach((m) => m.userData.part && parts.add(m.userData.part)));
      const paint = (m: THREE.Material) => {
        if (!m.userData.part) return recoloured(m, shade, part);
        // A scanned piece has one picture for all of it, in which wood and cloth have to be told apart.
        if (m.userData.painted) return recoloured(m, shade, m.userData.part === part || part === "fronts" ? "body" : part);
        return covered(m, part, parts) ? recoloured(m, shade, "body") : m;
      };
      each((o) => (o.material = Array.isArray(o.material) ? o.material.map(paint) : paint(o.material)));
    }
    // Taps and shower fittings are all the one metal in a room.
    if (isSanitary(item.kind)) {
      const look = metal ?? metalIn(undefined, styleOfItem(style, item) ?? DEFAULT_INTERIOR_STYLE);
      copy.traverse((o) => {
        if (o instanceof THREE.Mesh) o.material = Array.isArray(o.material) ? o.material.map((m) => inMetal(m, look)) : inMetal(o.material, look);
      });
    }
    const holder = new THREE.Group();
    const count = assetCount(item, asset);
    for (let i = 0; i < count; i++) {
      const unit = i ? copy.clone(true) : copy;
      unit.position.x += (i - (count - 1) / 2) * asset.catalog[0];
      holder.add(unit);
    }
    const [sx, sy, sz] = assetScale(item, asset);
    holder.scale.set(sx, sy, sz);
    holder.rotation.y = (item.rotation * Math.PI) / 180;
    // What hangs on a wall has its back just clear of it, however deep its frame: sunk in, a picture's canvas would be lost.
    const at = mountOf(item.kind) === "wall" ? toPlan(item, { x: 0, y: (item.depth - asset.dims[1] * sz) / 2 - 0.006 }) : item.position;
    holder.position.set(at.x, 0, -at.y);
    holder.userData.furnitureId = item.id;
    return holder;
  },
};

/** Each placed piece's style: its room's own where it has one, else the house's. */
export const placementStyles = (placements: FurniturePlacement[] | undefined, house: InteriorStyle | undefined): StyleOf => {
  const own = new Map((placements ?? []).filter((p) => p.style).map((p) => [p.item.id, p.style]));
  return (item) => own.get(item.id) ?? house;
};
