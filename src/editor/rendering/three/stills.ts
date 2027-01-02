import { styleResolver } from "@/domain/interior/itemStyles";
import * as THREE from "three";
import { floorsOf, groundLevel, levelOf } from "@/domain/plan/levels";
import type { Rect } from "@/domain/geometry/vector";
import type { Level, PlanDocument } from "@/domain/plan/types";
import { roofOptions } from "@/domain/project/exterior";
import type { Appearance } from "@/domain/project/schema";
import { exteriorAnglePose } from "../scene/exteriorAngles";
import { aerialCameraPose, exteriorCameraPose, flightsOf, roomCameraPose, spotCameraPose, type CameraPose } from "../scene/roomCamera";
import type { StillTarget } from "@/domain/design/renderRequest";
import { buildBuildingModel, planOf } from "./buildingModel";
import { ensureFurnitureModels, furnitureModels, furnitureModelsGeneration } from "./furnitureAssets";
import type { HouseModel } from "./houseModel";
import { batch } from "./batching";
import { Picture } from "./picture";
import { syncTrees } from "./planting";
import { applyLighting, buildHouse, clearGroup, disposeEnvironments, disposeSky, softwareRenderer, TextureCache, type LightOptions, type LightTarget } from "./sceneBuilder";
import { clearGlass, InteriorLook, lightGarden, sealWalls } from "./interiorLook";
import { buildInteriors, roomAround, type RoomInterior } from "./interiorModel";
import { buildInteriorScene, shutDoorsOf } from "./interiorScene";

/**
 * Still images of any plan from 3D, without the interactive viewer on
 * screen: a room from inside, or the house from the street. One shared
 * off-screen renderer (browsers allow only a handful of WebGL contexts) and
 * a small cache of built scenes, so a board of concept cards stays cheap.
 */

export type StillView = StillTarget;

export interface StillOptions {
  width: number;
  height: number;
  appearance: Appearance;
  /** JPEG quality, 0–1. */
  quality?: number;
  /** How many samples of a room's light to gather: more is smoother and slower. */
  samples?: number;
  /** The house in the evening, as the app shows it; otherwise by day, for documents and photo renders. */
  dusk?: boolean;
}

interface Prepared extends LightTarget {
  plan: PlanDocument;
  model: HouseModel;
  key: string;
  group: THREE.Group;
  exposure: number;
  rooms: RoomInterior[];
}

const CACHE_SIZE = 3;
/** Enough for a small picture to look clean, and a page of them still quick. */
const STILL_SAMPLES = 32;
const LIGHT: LightOptions = { lighting: "midday", sky: "clear", shadows: true, sunAzimuth: 0 };
const DUSK: LightOptions = { ...LIGHT, lighting: "evening" };
let look: InteriorLook | null = null;
const textures = new TextureCache();
let renderer: THREE.WebGLRenderer | null = null;
let picture: Picture | null = null;
let unavailable = false;
let prepared: Prepared[] = [];

function getRenderer(): THREE.WebGLRenderer | null {
  if (renderer || unavailable) return renderer;
  if (typeof document === "undefined") return null;
  // ?webgl=off: behave as on a machine without WebGL, to check the pages still read without pictures.
  if (new URLSearchParams(window.location.search).get("webgl") === "off") {
    unavailable = true;
    return null;
  }
  try {
    const canvas = document.createElement("canvas");
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(1);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.localClippingEnabled = true;
    textures.detail = !softwareRenderer(renderer);
    renderer.toneMapping = textures.detail ? THREE.NeutralToneMapping : THREE.ACESFilmicToneMapping;
    picture = textures.detail ? new Picture(renderer) : null;
    canvas.addEventListener("webglcontextlost", () => disposeStills());
    return renderer;
  } catch {
    unavailable = true;
    return null;
  }
}

function prepare(plan: PlanDocument, appearance: Appearance, mode: StillView["kind"], r: THREE.WebGLRenderer, dusk = false): Prepared {
  const interior = mode === "room";
  // Scenes built while furniture models were still loading are built again once they've come.
  const key = JSON.stringify([appearance, mode, dusk, furnitureModelsGeneration()]);
  const hit = prepared.find((p) => p.plan === plan && p.key === key);
  if (hit) {
    // Most recently used last.
    prepared = [...prepared.filter((p) => p !== hit), hit];
    return hit;
  }
  const scene = new THREE.Scene();
  const hemi = new THREE.HemisphereLight();
  const sun = new THREE.DirectionalLight();
  sun.castShadow = true;
  sun.shadow.mapSize.setScalar(textures.detail ? 2048 : 1024);
  sun.shadow.radius = 2;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  const nightLights = new THREE.Group();
  const group = new THREE.Group();
  scene.add(hemi, sun, sun.target, group, nightLights);
  // A roof gives rooms a ceiling; dimensions and cutaways are for the interactive view.
  // From above the roof comes off, to see into the rooms.
  const model = buildBuildingModel(plan, { cutaway: false, roof: mode !== "aerial", dimensions: false, landscape: true, furniture: true, ...roofOptions(appearance) });
  buildHouse(group, model, { appearance, ground: "lawn", landscape: true, labels: false }, textures, furnitureModels);
  let rooms: RoomInterior[] = [];
  if (interior) {
    // Ceilings on every floor, trims, rugs, curtains and lamps, as in the live view.
    rooms = buildInteriors(plan, null, appearance.interiorStyle);
    const ceilings = model.ceilings ?? model.slabs.map((rect) => ({ rect, z: model.wallHeight }));
    group.add(buildInteriorScene(rooms, ceilings, { style: appearance.interiorStyle, furnished: true, detail: textures.detail }, textures).group);
    clearGlass(group, true);
    sealWalls(group, true);
  }
  batch(group);
  const entry: Prepared = { plan, model, key, group, scene, renderer: r, hemi, sun, nightLights, exposure: 1, rooms };
  applyLighting(entry, model, dusk ? DUSK : LIGHT, textures);
  entry.exposure = r.toneMappingExposure;
  prepared.push(entry);
  while (prepared.length > CACHE_SIZE) {
    const old = prepared.shift()!;
    clearGroup(old.group, textures);
    clearGroup(old.nightLights, textures);
    disposeSky(old.renderer, old.scene);
  }
  return entry;
}

/** Where the camera stands; a room upstairs is seen from its own floor, and the house from outside is framed to its full height. */
function poseFor(plan: PlanDocument, model: HouseModel, view: StillView, aspect: number): CameraPose | null {
  const raise = (pose: CameraPose | null, eye: number, target: number): CameraPose | null =>
    pose && { ...pose, eye: { ...pose.eye, z: pose.eye.z + eye }, target: { ...pose.target, z: pose.target.z + target } };
  if (view.kind === "room") {
    const level = levelOf(plan, view.roomId);
    const z = level?.elevation ?? 0;
    if (!level) return null;
    return raise(view.spot ? spotCameraPose(view.spot, aspect) : roomCameraPose(level, view.roomId, aspect, flightsOf(plan, level.id)), z, z);
  }
  const ground = groundLevel(plan);
  const extra = Math.max(0, model.wallHeight - 3);
  if (view.kind === "aerial") return raise(aerialCameraPose(ground, aspect), extra, 0);
  const pose = raise(exteriorCameraPose(ground, aspect), extra * 0.6, extra / 2);
  // A tall house, or one under a pitched roof, is framed by its full height.
  const framed = pose && (extra > 0 || model.roofs) && model.outside ? backedOff(pose, model.outside, model.roofs ? (model.top ?? model.wallHeight) : model.wallHeight + PARAPET_TOP) : pose;
  return framed && exteriorAnglePose(framed, view.angle);
}

/** Roof slab and parapet above the tallest wall. */
const PARAPET_TOP = 0.55;

/**
 * Steps the camera back from a tall house until its full height fits the
 * frame with a margin: the single-storey framing goes by width alone, which
 * puts a compact two-storey house's wall across the whole picture.
 */
function backedOff(pose: CameraPose, outside: Rect, top: number): CameraPose {
  const dx = pose.eye.x - pose.target.x;
  const dy = pose.eye.y - pose.target.y;
  const distance = Math.hypot(dx, dy);
  const reach = Math.max(outside.maxX - outside.minX, outside.maxY - outside.minY) / 2;
  // A gable facing the camera has its peak on the near side, so the whole rise above the target has to fit from there.
  const rise = Math.max(0.75 * top, 1.1 * (top - pose.target.z));
  const needed = reach + rise / Math.tan((pose.vfov * Math.PI) / 360);
  const k = Math.max(1, needed / distance);
  return { ...pose, eye: { ...pose.eye, x: pose.target.x + dx * k, y: pose.target.y + dy * k } };
}

/** Trees standing between the camera and the house step aside; those to either side stay and frame it. */
function clearView(group: THREE.Group, eye: { x: number; y: number }, o: Rect) {
  const middle = { x: (o.minX + o.maxX) / 2, y: (o.minY + o.maxY) / 2 };
  const forward = Math.atan2(middle.y - eye.y, middle.x - eye.x);
  const aside = (p: { x: number; y: number }) => {
    const a = Math.atan2(p.y - eye.y, p.x - eye.x) - forward;
    return Math.atan2(Math.sin(a), Math.cos(a));
  };
  const corners = [aside({ x: o.minX, y: o.minY }), aside({ x: o.maxX, y: o.minY }), aside({ x: o.minX, y: o.maxY }), aside({ x: o.maxX, y: o.maxY })];
  const [left, right] = [Math.min(...corners), Math.max(...corners)];
  const far = Math.hypot(middle.x - eye.x, middle.y - eye.y);
  for (const tree of group.children) {
    if (!tree.userData.tree) continue;
    const at = { x: tree.position.x, y: -tree.position.z };
    const a = aside(at);
    tree.visible = Math.hypot(at.x - eye.x, at.y - eye.y) > far || a < left || a > right;
  }
  syncTrees(group);
}

function draw(source: Level | PlanDocument, view: StillView, opts: StillOptions): HTMLCanvasElement | null {
  const r = getRenderer();
  if (!r) return null;
  const plan = planOf(source);
  try {
    const entry = prepare(plan, opts.appearance, view.kind, r, opts.dusk && view.kind !== "room");
    const { scene, exposure, model } = entry;
    const pose = poseFor(plan, model, view, opts.width / opts.height);
    if (!pose) return null;
    r.toneMappingExposure = exposure;
    const camera = new THREE.PerspectiveCamera(pose.vfov, opts.width / opts.height, 0.05, 400);
    camera.position.set(pose.eye.x, pose.eye.z, -pose.eye.y);
    camera.lookAt(pose.target.x, pose.target.z, -pose.target.y);
    r.setSize(opts.width, opts.height, false);
    if (view.kind === "room") {
      // Each room by the light of its own windows.
      applyLighting(entry, model, LIGHT, textures);
      if (model.outside && textures.detail) lightGarden(entry.group, scene, model.outside, scene.environmentIntensity);
      look ??= new InteriorLook(r);
      scene.add(look.group);
      const room = roomAround(entry.rooms, pose.eye, pose.eye.z);
      look.enter(entry, room, LIGHT);
      shutDoorsOf(entry.group, room);
      if (textures.detail && look.expose(scene, camera, opts.samples ?? STILL_SAMPLES, false)) return r.domElement;
      if (textures.detail && !look.failed && look.render(scene, camera)) return r.domElement;
    }
    if (textures.detail && view.kind === "exterior" && model.outside) clearView(entry.group, pose.eye, model.outside);
    if (picture) picture.render(scene, camera);
    else r.render(scene, camera);
    return r.domElement;
  } catch {
    return null;
  }
}

/** Loads the furniture models a plan's stills will show; render after it resolves to get models rather than boxes. Never rejects. */
export function prepareStillModels(source: Level | PlanDocument, appearance: Appearance): Promise<void> {
  const plan = planOf(source);
  return ensureFurnitureModels(
    floorsOf(plan).flatMap((level) => Object.values(level.furniture)),
    styleResolver(floorsOf(plan), appearance.interiorStyle),
  );
}

/** A still of a plan (or one floor) as a JPEG data URL, or null where WebGL isn't available or the room is gone. */
export function renderStill(plan: Level | PlanDocument, view: StillView, opts: StillOptions): string | null {
  return draw(plan, view, opts)?.toDataURL("image/jpeg", opts.quality ?? 0.85) ?? null;
}

/** A still as a JPEG blob, for uploading. */
export async function renderStillBlob(plan: Level | PlanDocument, view: StillView, opts: StillOptions): Promise<Blob | null> {
  await prepareStillModels(plan, opts.appearance);
  const canvas = draw(plan, view, { samples: 96, ...opts });
  if (!canvas) return null;
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), "image/jpeg", opts.quality ?? 0.88));
}

/** Frees the renderer and cached scenes (also after a lost WebGL context). */
export function disposeStills() {
  for (const p of prepared) {
    clearGroup(p.group, textures);
    clearGroup(p.nightLights, textures);
  }
  prepared = [];
  picture?.dispose();
  picture = null;
  look?.dispose();
  look = null;
  if (renderer) disposeEnvironments(renderer);
  renderer?.dispose();
  renderer = null;
}
