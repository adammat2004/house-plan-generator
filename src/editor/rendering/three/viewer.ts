import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import { CSS2DRenderer } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import { analyzeEnvelope } from "@/domain/geometry/envelope";
import { groundLevel, levelOf } from "@/domain/plan/levels";
import type { Id, PlanDocument, RoomType } from "@/domain/plan/types";
import { ELEMENT_LIMITS } from "@/domain/exterior/catalog";
import type { ElementKind, Level, Opening } from "@/domain/plan/types";
import { effectiveRoofPitch } from "@/domain/project/exterior";
import type { Appearance } from "@/domain/project/schema";
import { PLAN_THEME } from "../konva/theme";
import { buildBuildingModel } from "./buildingModel";
import { alongWall, facePoint, isOpeningKind, nearestWall, offsetFor, OPENING_SIZE, outsideAxes, outwardOf, STEP, wallAngle, type OpeningSize, type PartKind, type Spot } from "./elementPlacement";
export type { OpeningSize };
import type { WallAxis } from "@/domain/geometry/walls";
import { ensureFurnitureModels, furnitureModels, furnitureModelsReady, placedItems, placementStyles } from "./furnitureAssets";
import type { HouseModel, HouseModelOptions } from "./houseModel";
import { roomCameraPose } from "../scene/roomCamera";
import { applyLighting, buildHouse, clearGroup, disposeEnvironments, softwareRenderer, TextureCache, type Ground, type Lighting, type Sky } from "./sceneBuilder";

export type { Lighting };

/**
 * The three.js side of the 3D view: turns a HouseModel into meshes and runs
 * the camera, lights and picking. Plan (x, y) maps to three (x, −z), height
 * to +y. Imperative by design; ThreeView feeds it state from the stores.
 */

/**
 * "exterior" is the garden-side quick view, orbitable like "orbit"; "front",
 * "back" and "side" look square at the street side, the garden side and the
 * side between them, for the Exterior tab.
 */
export type CameraMode = "orbit" | "pan" | "walk" | "interior" | "aerial" | "exterior" | "front" | "back" | "side";

export interface ViewerState {
  plan: PlanDocument;
  /** The highest floor shown; every floor when absent. */
  upTo?: Id | null;
  display: HouseModelOptions;
  appearance: Appearance;
  lighting: Lighting;
  shadows: boolean;
  sunAzimuth: number;
  /** The site's north, degrees clockwise from up the plan. */
  north?: number;
  ground: Ground;
  sky: Sky;
  selectedRoomId: Id | null;
  /** In Exterior: porches, chimneys and dormers can be dragged along the walls, and clicks pick them or an outside wall instead of a room. */
  editParts?: boolean;
  /** The porch, chimney, dormer, door, window or outside wall picked, outlined in the view. */
  selectedPart?: ViewerPick | null;
  /** In Exterior: a drag on a wall marks out a rectangle on it, instead of turning the view. */
  drawing?: boolean;
}

/** What a click in the view picks. */
export type ViewerPick = { kind: "room" | "element" | "wall" | "opening"; id: Id };


/** A porch, chimney or dormer moved to a spot, or a new one added there; or the same for a door or window. */
export type PartChange =
  | { kind: "move"; elementId: Id; spot: Spot }
  | { kind: "add"; element: ElementKind; width: number; spot: Spot }
  | { kind: "moveOpening"; openingId: Id; spot: Spot; sill?: number }
  | { kind: "addOpening"; opening: "window" | "door"; size: OpeningSize; spot: Spot };

/** A rectangle marked out on an outside wall: along it from `from` to `to`, and from `bottom` to `top` above its floor. */
export interface Sketch {
  levelId: Id;
  wallId: Id;
  from: number;
  to: number;
  bottom: number;
  top: number;
  /** Where on the page it ended, to show what to put there. */
  screen: { x: number; y: number };
}



export interface ViewerHandlers {
  select(pick: ViewerPick | null): void;
  /** Null when the change would be accepted, else why not. */
  check?(change: PartChange): string | null;
  /** Makes the change (a move once a drag ends). */
  commit?(change: PartChange): void;
  /** A rectangle was marked out on a wall while drawing. */
  drawn?(sketch: Sketch): void;
}

/** A door or window being dragged along the walls of its floor, or up and down. */
interface OpeningDrag {
  opening: Opening;
  level: Level;
  /** How far the pointer was from its middle along the wall, and above its sill, when it was grabbed. */
  grab: number | null;
  lift: number;
  start: { x: number; y: number; id: number };
  moved: boolean;
  spot: Spot | null;
  sill: number;
  problem: string | null;
}

/** A rectangle being marked out on a wall's outside face. */
interface SketchDrag {
  level: Level;
  axis: WallAxis;
  from: { s: number; z: number };
  to: { s: number; z: number };
  start: { id: number };
}

/** A porch, chimney or dormer being dragged along the walls. */
interface PartDrag {
  elementId: Id;
  kind: ElementKind;
  width: number;
  level: Level;
  from: Spot;
  /** How far the pointer was from the element's middle, along the wall, when it was grabbed. */
  grab: number | null;
  start: { x: number; y: number; id: number };
  moved: boolean;
  spot: Spot | null;
  problem: string | null;
}

const OK_COLOUR = PLAN_THEME.accent;
const BAD_COLOUR = "#c2462f";
const UP = new THREE.Vector3(0, 1, 0);

const EYE = 1.6;
const DAY_ROOMS: ReadonlySet<RoomType> = new Set(["living", "kitchen", "kitchen_dining", "dining", "office"]);

export class HouseViewer {
  readonly renderer: THREE.WebGLRenderer;
  private readonly labelRenderer: CSS2DRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(45, 1, 0.1, 400);
  private readonly controls: OrbitControls;
  readonly hemi = new THREE.HemisphereLight();
  readonly sun = new THREE.DirectionalLight();
  private house = new THREE.Group();
  readonly nightLights = new THREE.Group();
  private floors: THREE.Mesh[] = [];
  private model: HouseModel | null = null;
  private state: ViewerState | null = null;
  private houseKey = "";
  private mode: CameraMode = "orbit";
  private readonly textures = new TextureCache();
  private readonly keys = new Set<string>();
  private walk = { yaw: 0, pitch: -0.05 };
  private down: { x: number; y: number; id: number } | null = null;
  private last = performance.now();
  private active = true;
  private readonly handlers: ViewerHandlers;
  /** Each porch's, chimney's and dormer's meshes, grouped so a drag moves them as one. */
  private parts = new Map<Id, THREE.Group>();
  private partDrag: PartDrag | null = null;
  private openingDrag: OpeningDrag | null = null;
  private sketch: SketchDrag | null = null;
  private readonly outline = new THREE.Box3Helper(new THREE.Box3(), OK_COLOUR);
  private readonly ghost = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: OK_COLOUR, transparent: true, opacity: 0.35, depthWrite: false }));

  constructor(private readonly container: HTMLElement, handlers: ViewerHandlers) {
    this.handlers = handlers;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    // Furniture models are cut by a clipping plane in the cutaway.
    this.renderer.localClippingEnabled = true;
    this.textures.detail = !softwareRenderer(this.renderer);
    this.renderer.domElement.className = "three-canvas";
    this.renderer.domElement.tabIndex = 0;
    container.appendChild(this.renderer.domElement);
    this.labelRenderer = new CSS2DRenderer();
    this.labelRenderer.domElement.className = "three-labels";
    container.appendChild(this.labelRenderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.495;

    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.02;
    // Lighter shadows read calmer, and keep the shaded side of the house legible.
    this.sun.shadow.intensity = 0.7;
    this.scene.add(this.hemi, this.sun, this.sun.target, this.house, this.nightLights);
    this.outline.visible = false;
    this.ghost.visible = false;
    this.ghost.renderOrder = 2;
    this.scene.add(this.outline, this.ghost);

    const el = this.renderer.domElement;
    // Capturing, so a grabbed porch stops the orbit before the controls start it.
    el.addEventListener("pointerdown", this.pointerDown, true);
    el.addEventListener("pointermove", this.pointerMove);
    el.addEventListener("pointerup", this.pointerUp);
    el.addEventListener("pointercancel", this.pointerCancel);
    el.addEventListener("keydown", this.keyDown);
    el.addEventListener("keyup", this.keyUp);
    el.addEventListener("blur", () => this.keys.clear());
    this.resize();
    this.renderer.setAnimationLoop(this.tick);
  }

  // ── State ────────────────────────────────────────────────────────────
  update(state: ViewerState) {
    const prev = this.state;
    this.state = state;
    const key = JSON.stringify([state.display, state.appearance, state.ground]);
    const rebuilt = !prev || prev.plan !== state.plan || prev.upTo !== state.upTo || key !== this.houseKey;
    if (rebuilt) {
      this.houseKey = key;
      this.rebuild();
      if (!prev) this.setCamera("orbit");
    }
    if (rebuilt || prev.lighting !== state.lighting || prev.shadows !== state.shadows || prev.sunAzimuth !== state.sunAzimuth || prev.north !== state.north || prev.sky !== state.sky) this.light();
    if (rebuilt || prev.selectedRoomId !== state.selectedRoomId) this.highlight();
    if (rebuilt || prev.selectedPart?.id !== state.selectedPart?.id || prev.editParts !== state.editParts) this.showOutline();
    if (!state.editParts && this.partDrag) this.cancelPartDrag();
    if ((!state.editParts || !state.drawing) && this.sketch) this.endSketch();
    if (prev?.drawing !== state.drawing) this.renderer.domElement.style.cursor = state.drawing ? "crosshair" : "";
  }

  setActive(active: boolean) {
    this.active = active;
    if (active) this.last = performance.now();
  }

  /** Widths covered by panels on the left and right; the view is centred in what's left. */
  private insets = { left: 0, right: 0 };

  setInsets(left: number, right: number) {
    if (left === this.insets.left && right === this.insets.right) return;
    this.insets = { left, right };
    this.resize();
  }

  resize() {
    const w = Math.max(this.container.clientWidth, 1);
    const h = Math.max(this.container.clientHeight, 1);
    this.renderer.setSize(w, h);
    this.labelRenderer.setSize(w, h);
    this.camera.aspect = w / h;
    // Shift the picture left by half the covered width so the house sits in the visible part.
    const shift = Math.max(-w / 4, Math.min((this.insets.right - this.insets.left) / 2, w / 4));
    if (shift !== 0) this.camera.setViewOffset(w, h, shift, 0, w, h);
    else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
  }

  // ── Building ─────────────────────────────────────────────────────────
  private rebuild() {
    const state = this.state!;
    clearGroup(this.house, this.textures);
    const options = { ...state.display, roofForm: state.appearance.roofForm, roofPitch: effectiveRoofPitch(state.appearance), ...(state.appearance.gableFacing ? { gableFacing: state.appearance.gableFacing } : {}), upTo: state.upTo };
    let model: ReturnType<typeof buildBuildingModel>;
    try {
      model = buildBuildingModel(state.plan, options);
    } catch (error) {
      // The roof is the fragile part (polygon unions); the house still shows without it.
      console.warn("The roof couldn't be built, so the house is shown without it.", error);
      model = buildBuildingModel(state.plan, { ...options, roof: false });
    }
    this.model = model;
    this.floors = buildHouse(this.house, model, { appearance: state.appearance, ground: state.ground, landscape: state.display.landscape, labels: true }, this.textures, furnitureModels);
    this.groupParts();
    this.partDrag = null;
    this.openingDrag = null;
    // Furniture shows as boxes until its models arrive, then the house is built again with them.
    const items = placedItems(model.furniture);
    const style = placementStyles(model.furniture, state.appearance.interiorStyle);
    this.modelsReady = furnitureModelsReady(items, style)
      ? Promise.resolve()
      : ensureFurnitureModels(items, style).then(() => {
          if (this.model !== model || this.disposed) return;
          this.rebuild();
          this.highlight();
        });
  }

  private modelsReady: Promise<void> = Promise.resolve();
  private disposed = false;

  /** Resolves once the furniture models the current house needs are drawn. */
  async furnitureReady(): Promise<void> {
    let seen: Promise<void> | null = null;
    while (seen !== this.modelsReady) {
      seen = this.modelsReady;
      await seen;
    }
  }

  /** How many pieces are drawn from library models, and how many from boxes. */
  furnitureStats(): { models: number; boxes: number } {
    let models = 0;
    const boxed = new Set<string>();
    this.house.traverse((o) => {
      if (o.userData.furnitureId && !(o instanceof THREE.Mesh)) models++;
    });
    for (const b of this.model?.boxes ?? []) if (b.furnitureId) boxed.add(b.furnitureId);
    return { models, boxes: Math.max(0, boxed.size - models) };
  }

  /** Gathers each element's meshes into a group of its own. */
  private groupParts() {
    this.parts.clear();
    for (const child of [...this.house.children]) {
      const id = child.userData.elementId as Id | undefined;
      if (!id) continue;
      let group = this.parts.get(id);
      if (!group) {
        group = new THREE.Group();
        group.userData.elementId = id;
        this.house.add(group);
        this.parts.set(id, group);
      }
      group.add(child);
    }
  }

  /** Outlines the picked porch, chimney, dormer or outside wall: green, or red while a drag would be refused. */
  private showOutline() {
    const pick = this.state?.editParts ? this.state.selectedPart : null;
    const drag = this.partDrag?.moved ? this.partDrag : null;
    const box = this.outline.box.makeEmpty();
    if (drag) box.setFromObject(this.parts.get(drag.elementId)!);
    else if (pick?.kind === "element" && this.parts.has(pick.id)) box.setFromObject(this.parts.get(pick.id)!);
    else if (pick?.kind === "wall") this.house.traverse((o) => o.userData.outsideWallId === pick.id && box.expandByObject(o));
    else if (pick?.kind === "opening") this.house.traverse((o) => o.userData.openingId === pick.id && box.expandByObject(o));
    if (!box.isEmpty()) box.expandByScalar(0.04);
    (this.outline.material as THREE.LineBasicMaterial).color.set(drag?.problem || (this.openingDrag?.moved && this.openingDrag.problem) ? BAD_COLOUR : OK_COLOUR);
    this.outline.visible = !box.isEmpty();
  }

  private light() {
    applyLighting(this, this.model, this.state!, this.textures);
  }

  private highlight() {
    const id = this.state?.selectedRoomId ?? null;
    for (const mesh of this.floors) {
      const material = mesh.material as THREE.MeshStandardMaterial;
      const selected = mesh.userData.roomId === id;
      material.emissive.set(selected ? PLAN_THEME.accent : "#000000");
      material.emissiveIntensity = selected ? 0.35 : 0;
    }
  }

  // ── Cameras ──────────────────────────────────────────────────────────
  private frame() {
    const o = this.model?.outside ?? { minX: -5, minY: -5, maxX: 5, maxY: 5 };
    const c = new THREE.Vector3((o.minX + o.maxX) / 2, 0, -(o.minY + o.maxY) / 2);
    const size = Math.max(o.maxX - o.minX, o.maxY - o.minY, 4);
    // How much taller than a bungalow the house stands: cameras rise and aim higher by part of it.
    const extra = Math.max(0, (this.model?.wallHeight ?? 0) - 3);
    return { o, c, size, extra };
  }

  /** Room to stand in: the given one, the selected one, else the largest day room. */
  private interiorRoom(roomId?: Id | null) {
    const floors = this.model?.floors ?? [];
    const id = roomId ?? this.state?.selectedRoomId;
    return floors.find((f) => f.roomId === id) ?? [...floors].filter((f) => DAY_ROOMS.has(f.type)).sort((a, b) => b.area - a.area)[0] ?? floors[0];
  }

  /** The compass side the garden is on: the rear wall's side, else north. */
  private rearSide(): "north" | "south" | "east" | "west" {
    const ground = this.state ? groundLevel(this.state.plan) : null;
    const env = ground ? analyzeEnvelope(ground) : null;
    return env?.ok && ground?.rearWallId ? (env.info.sideOfWall[ground.rearWallId] ?? "north") : "north";
  }

  /** Where a camera mode stands and looks. */
  private pose(mode: CameraMode, roomId?: Id | null): { position: THREE.Vector3; target: THREE.Vector3 } {
    const { o, c, size, extra } = this.frame();
    if (mode === "aerial") return { position: new THREE.Vector3(c.x + size * 0.15, size * 1.9 + extra, c.z + size * 0.55), target: c.clone() };
    if (mode === "interior") {
      const room = this.interiorRoom(roomId);
      const level = room && this.state ? levelOf(this.state.plan, room.roomId) : undefined;
      const view = room && level ? roomCameraPose(level, room.roomId, this.camera.aspect || 1.5) : null;
      if (view) {
        const z = room!.z ?? 0;
        return { position: new THREE.Vector3(view.eye.x, view.eye.z + z, -view.eye.y), target: new THREE.Vector3(view.target.x, view.target.z + z, -view.target.y) };
      }
    }
    if (mode === "walk") {
      // Start outside the front (south) of the house, looking in.
      return { position: new THREE.Vector3(c.x, EYE, -(o.minY - 3)), target: new THREE.Vector3(c.x, EYE, c.z) };
    }
    if (mode === "front" || mode === "back" || mode === "side") {
      // Square on to one face of the house, a little above eye height, far enough back to see it whole.
      const rear = this.rearSide();
      const back = { north: [0, 1], south: [0, -1], east: [1, 0], west: [-1, 0] }[rear];
      const dir = mode === "back" ? back : mode === "front" ? [-back[0], -back[1]] : [back[1], -back[0]];
      // High enough to see over a front hedge, low enough to read as standing in the street,
      // and far enough back that the whole face, roof and all, fits the view however narrow it is.
      const across = dir[0] !== 0 ? o.maxY - o.minY : o.maxX - o.minX;
      const deep = dir[0] !== 0 ? o.maxX - o.minX : o.maxY - o.minY;
      const vHalf = THREE.MathUtils.degToRad(45) / 2;
      const hHalf = Math.atan(Math.tan(vHalf) * (this.camera.aspect || 1.5));
      const tall = (this.model?.wallHeight ?? 2.4) + 3;
      const fit = Math.max((across / 2 + 1.5) / Math.tan(hHalf), (tall / 2 + 1) / Math.tan(vHalf)) + deep / 2;
      const distance = Math.max(size * 1.35 + extra, fit);
      return {
        position: new THREE.Vector3(c.x + dir[0] * distance, size * 0.24 + extra * 0.6, c.z - dir[1] * distance),
        target: new THREE.Vector3(c.x, 1.2 + extra / 2, c.z),
      };
    }
    if (mode === "exterior") {
      // From the garden, across the rear corner.
      const rear = this.rearSide();
      const dir = { north: [0.45, 1], south: [-0.45, -1], east: [1, -0.45], west: [-1, 0.45] }[rear];
      return { position: new THREE.Vector3(c.x + dir[0] * size * 1.7, 3.2 + extra * 0.6, c.z - dir[1] * size * 1.7), target: new THREE.Vector3(c.x, 1.2 + extra / 2, c.z) };
    }
    return { position: new THREE.Vector3(c.x + size * 0.85, size * 1.05 + extra * 0.6, c.z + size * 1.25), target: new THREE.Vector3(c.x, 0.6 + extra / 2, c.z) };
  }

  setCamera(mode: CameraMode, roomId?: Id | null) {
    this.mode = mode;
    // Wider lens inside, as a person would see the room.
    this.camera.fov = mode === "interior" || mode === "walk" ? 68 : 45;
    this.camera.updateProjectionMatrix();
    const { position, target } = this.pose(mode === "pan" ? "orbit" : mode, roomId);
    this.camera.position.copy(position);
    this.controls.target.copy(target);
    this.controls.enabled = mode !== "walk";
    this.controls.mouseButtons = {
      LEFT: mode === "pan" ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: mode === "pan" ? THREE.MOUSE.ROTATE : THREE.MOUSE.PAN,
    };
    this.controls.minDistance = mode === "interior" ? 0.3 : 2;
    this.controls.maxDistance = 120;
    this.camera.lookAt(target);
    if (mode === "walk") {
      const d = target.clone().sub(position);
      this.walk = { yaw: Math.atan2(-d.x, -d.z), pitch: -0.05 };
      this.renderer.domElement.focus();
    }
    this.controls.update();
  }

  // ── Input ────────────────────────────────────────────────────────────
  private pointerDown = (e: PointerEvent) => {
    this.down = { x: e.clientX, y: e.clientY, id: e.pointerId };
    if (this.mode === "walk") this.renderer.domElement.setPointerCapture(e.pointerId);
    else if (this.state?.editParts && e.button === 0 && !this.partDrag && !this.openingDrag) {
      if (this.state.drawing) this.startSketch(e);
      else this.grabPart(e);
    }
  };

  private pointerMove = (e: PointerEvent) => {
    const sketch = this.sketch;
    if (sketch && sketch.start.id === e.pointerId) {
      this.moveSketch(e);
      return;
    }
    const held = this.openingDrag;
    if (held && held.start.id === e.pointerId) {
      if (!held.moved && Math.hypot(e.clientX - held.start.x, e.clientY - held.start.y) <= 4) return;
      held.moved = true;
      this.dragOpening(e);
      return;
    }
    const drag = this.partDrag;
    if (drag && drag.start.id === e.pointerId) {
      if (!drag.moved && Math.hypot(e.clientX - drag.start.x, e.clientY - drag.start.y) <= 4) return;
      drag.moved = true;
      this.dragPart(e);
      return;
    }
    if (this.state?.editParts && !this.state.drawing && this.mode !== "walk" && e.buttons === 0) {
      // Porches, chimneys, dormers, doors and windows can be grabbed.
      const hit = this.pickHits(this.rayAt(e.clientX, e.clientY))[0];
      this.renderer.domElement.style.cursor = hit && (this.partOf(hit.object) || hit.object.userData.openingId) ? "grab" : "";
    }
    if (this.mode !== "walk" || !this.down || this.down.id !== e.pointerId) return;
    this.walk.yaw -= e.movementX * 0.005;
    this.walk.pitch = Math.max(-1.2, Math.min(1.2, this.walk.pitch - e.movementY * 0.005));
  };

  private pointerUp = (e: PointerEvent) => {
    const d = this.down;
    this.down = null;
    const sketch = this.sketch;
    if (sketch && sketch.start.id === e.pointerId) {
      this.finishSketch(sketch, e);
      return;
    }
    const held = this.openingDrag;
    if (held && held.start.id === e.pointerId) {
      this.endOpeningDrag(held);
      return;
    }
    const drag = this.partDrag;
    if (drag && drag.start.id === e.pointerId) {
      this.endPartDrag(drag);
      return;
    }
    if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) return;
    const ray = this.rayAt(e.clientX, e.clientY);
    if (this.state?.editParts) {
      // A click in Exterior picks a porch, chimney or dormer, a door or window, or an outside wall; anything else picks the whole house.
      const hit = this.pickHits(ray)[0];
      const element = hit && this.partOf(hit.object);
      const opening = hit?.object.userData.openingId as Id | undefined;
      const wall = hit?.object.userData.outsideWallId as Id | undefined;
      this.handlers.select(element ? { kind: "element", id: element } : opening ? { kind: "opening", id: opening } : wall ? { kind: "wall", id: wall } : null);
      return;
    }
    // A click, not a drag: pick the room under the pointer.
    const hit = ray.intersectObjects(this.floors, false)[0];
    const roomId = hit?.object.userData.roomId as Id | undefined;
    this.handlers.select(roomId ? { kind: "room", id: roomId } : null);
  };

  private pointerCancel = () => {
    this.down = null;
    if (this.partDrag) this.cancelPartDrag();
    if (this.openingDrag) this.cancelOpeningDrag();
    if (this.sketch) this.endSketch();
  };

  // ── Porches, chimneys and dormers ────────────────────────────────────
  private rayAt(clientX: number, clientY: number) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    return ray;
  }

  /** What the ray meets, nearest first, looking through glass and leaving out `skip`'s pieces. */
  private solidHits(ray: THREE.Raycaster, skip?: Id) {
    return ray.intersectObject(this.house, true).filter((h) => {
      if (!(h.object instanceof THREE.Mesh) || !h.object.visible) return false;
      const material = Array.isArray(h.object.material) ? h.object.material[0] : h.object.material;
      if (material?.transparent) return false;
      return !skip || this.partOf(h.object) !== skip;
    });
  }

  /** What a click or grab can land on, nearest first: solid things, and the glass of windows. */
  private pickHits(ray: THREE.Raycaster) {
    return ray.intersectObject(this.house, true).filter((h) => {
      if (!(h.object instanceof THREE.Mesh) || !h.object.visible) return false;
      const material = Array.isArray(h.object.material) ? h.object.material[0] : h.object.material;
      return !material?.transparent || !!h.object.userData.openingId;
    });
  }

  /** The element a mesh belongs to, if any. */
  private partOf(o: THREE.Object3D): Id | null {
    for (let p: THREE.Object3D | null = o; p && p !== this.house; p = p.parent) if (p.userData.elementId) return p.userData.elementId as Id;
    return null;
  }

  private levelOfElement(id: Id): Level | null {
    return this.state?.plan.levels.find((l) => l.elements?.[id]) ?? null;
  }

  /** Starts a drag when the pointer goes down on a porch, chimney or dormer. */
  private grabPart(e: PointerEvent) {
    const hit = this.pickHits(this.rayAt(e.clientX, e.clientY))[0];
    if (hit?.object.userData.openingId && !this.partOf(hit.object)) return this.grabOpening(e, hit.object.userData.openingId as Id, hit.point);
    const id = hit && this.partOf(hit.object);
    const level = id ? this.levelOfElement(id) : null;
    const element = id && level?.elements?.[id];
    if (!id || !level || !element) return;
    const axis = outsideAxes(level).get(element.wallId);
    const along = axis ? alongWall(axis, { x: hit.point.x, y: -hit.point.z }) : null;
    this.partDrag = {
      elementId: id,
      kind: element.kind,
      width: element.width,
      level,
      from: { wallId: element.wallId, offset: element.offset },
      grab: along === null ? null : along - (element.offset + element.width / 2),
      start: { x: e.clientX, y: e.clientY, id: e.pointerId },
      moved: false,
      spot: null,
      problem: null,
    };
    // The orbit waits while the part is held.
    this.controls.enabled = false;
    this.renderer.domElement.setPointerCapture(e.pointerId);
    this.renderer.domElement.style.cursor = "grabbing";
  }

  /**
   * Where an element would land with the pointer here: on the outside wall of
   * its floor under the pointer, or the one nearest the roof or ground it's
   * over, else along the wall it's on.
   */
  private spotAt(clientX: number, clientY: number, level: Level, kind: PartKind, width: number, held?: { from: Spot; grab: number | null; skip: Id }): Spot | null {
    const axes = outsideAxes(level);
    const ray = this.rayAt(clientX, clientY);
    let target: { wallId: Id; along: number } | null = null;
    const hit = this.solidHits(ray, held?.skip)[0];
    if (hit) {
      const p = { x: hit.point.x, y: -hit.point.z };
      const wallId = hit.object.userData.outsideWallId as Id | undefined;
      const axis = wallId ? axes.get(wallId) : undefined;
      // Over the roof any wall will do, the nearest; over the ground only one close by.
      const onHouse = hit.point.y > level.elevation + 0.5;
      target = axis ? { wallId: wallId!, along: alongWall(axis, p) } : nearestWall(axes, p, onHouse ? Infinity : undefined);
    }
    if (!target && held) {
      // Over the sky: slide along the wall it's on, where the pointer meets that wall's face.
      const axis = axes.get(held.from.wallId);
      if (axis) {
        const out = outwardOf(axis);
        const a = facePoint(axis, 0);
        const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(new THREE.Vector3(out.x, 0, -out.y), new THREE.Vector3(a.x, 0, -a.y));
        const at = ray.ray.intersectPlane(plane, new THREE.Vector3());
        if (at) target = { wallId: held.from.wallId, along: alongWall(axis, { x: at.x, y: -at.z }) };
      }
    }
    if (!target) return null;
    const axis = axes.get(target.wallId)!;
    // On its own wall it keeps where it was held; on another, its middle comes under the pointer.
    const centre = held && held.grab !== null && target.wallId === held.from.wallId ? target.along - held.grab : target.along;
    const offset = offsetFor(level, axis, kind, width, centre, this.state?.plan.levels ?? [], held?.skip);
    return offset === null ? null : { wallId: target.wallId, offset };
  }

  private dragPart(e: PointerEvent) {
    const drag = this.partDrag!;
    const group = this.parts.get(drag.elementId);
    const spot = this.spotAt(e.clientX, e.clientY, drag.level, drag.kind, drag.width, { from: drag.from, grab: drag.grab, skip: drag.elementId });
    if (!group || !spot) return;
    drag.spot = spot;
    const unchanged = spot.wallId === drag.from.wallId && Math.abs(spot.offset - drag.from.offset) < 1e-6;
    drag.problem = unchanged ? null : (this.handlers.check?.({ kind: "move", elementId: drag.elementId, spot }) ?? null);
    // Carried as a whole: the turn and shift that take its old place on its wall to the new one.
    const axes = outsideAxes(drag.level);
    const [fromAxis, toAxis] = [axes.get(drag.from.wallId), axes.get(spot.wallId)];
    if (fromAxis && toAxis) {
      const a = facePoint(fromAxis, drag.from.offset);
      const b = facePoint(toAxis, spot.offset);
      const turn = wallAngle(toAxis) - wallAngle(fromAxis);
      const v = new THREE.Vector3(a.x, 0, -a.y).applyAxisAngle(UP, turn);
      group.rotation.set(0, turn, 0);
      group.position.set(b.x - v.x, 0, -b.y - v.z);
    }
    this.showOutline();
  }

  private endPartDrag(drag: PartDrag) {
    this.partDrag = null;
    this.controls.enabled = this.mode !== "walk";
    this.renderer.domElement.style.cursor = "";
    if (this.renderer.domElement.hasPointerCapture(drag.start.id)) this.renderer.domElement.releasePointerCapture(drag.start.id);
    this.handlers.select({ kind: "element", id: drag.elementId });
    const spot = drag.spot;
    const moved = drag.moved && spot && (spot.wallId !== drag.from.wallId || Math.abs(spot.offset - drag.from.offset) > 1e-6);
    if (moved && !drag.problem) this.handlers.commit?.({ kind: "move", elementId: drag.elementId, spot });
    // A refused or empty move puts it back; an accepted one has rebuilt the house already, and this is a no-op.
    this.resetPart(drag.elementId);
    this.showOutline();
  }

  private cancelPartDrag() {
    const drag = this.partDrag;
    this.partDrag = null;
    this.controls.enabled = this.mode !== "walk";
    this.renderer.domElement.style.cursor = "";
    if (drag) this.resetPart(drag.elementId);
    this.showOutline();
  }

  private resetPart(id: Id) {
    const group = this.parts.get(id);
    group?.position.set(0, 0, 0);
    group?.rotation.set(0, 0, 0);
  }

  /**
   * Shows where a new porch, chimney or dormer would go with the pointer at
   * this point of the page, as a see-through block, green or red; null when
   * it's not over the house.
   */
  previewPart(kind: PartKind, clientX: number, clientY: number, size?: OpeningSize): { spot: Spot; problem: string | null } | null {
    const plan = this.state?.plan;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const inside = clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom;
    if (isOpeningKind(kind)) return inside && plan ? this.previewOpening(kind, size ?? OPENING_SIZE[kind], clientX, clientY) : (this.endPreview(), null);
    const level = plan ? (kind === "dormer" ? plan.levels[plan.levels.length - 1] : plan.levels[0]) : null;
    const width = ELEMENT_LIMITS[kind].width.default;
    const spot = inside && level ? this.spotAt(clientX, clientY, level, kind, width) : null;
    const axis = spot && level ? outsideAxes(level).get(spot.wallId) : undefined;
    if (!spot || !level || !axis) {
      this.ghost.visible = false;
      return null;
    }
    const problem = this.handlers.check?.({ kind: "add", element: kind, width, spot }) ?? null;
    // Roughly the size it'll be: a porch's canopy, a stack up past the eaves, a dormer in the roof.
    const z = level.elevation;
    const wallTop = z + axis.wall.height;
    const [d0, d1, z0, z1] =
      kind === "porch"
        ? [0, ELEMENT_LIMITS.porch.depth.default, z, z + 2.5]
        : kind === "chimney"
          ? [0, ELEMENT_LIMITS.chimney.depth.default, z, wallTop + 1.5]
          : [-1.6, -0.3, wallTop - 0.2, wallTop + 1.4];
    this.showGhost(axis, spot.offset, width, d0, d1, z0, z1, !!problem);
    return { spot, problem };
  }

  /** Puts the see-through block on a wall: `d0` to `d1` out from its face, `z0` to `z1` up. */
  private showGhost(axis: WallAxis, offset: number, width: number, d0: number, d1: number, z0: number, z1: number, bad: boolean) {
    const out = outwardOf(axis);
    const face = facePoint(axis, offset + width / 2);
    const mid = (d0 + d1) / 2;
    this.ghost.position.set(face.x + out.x * mid, (z0 + z1) / 2, -(face.y + out.y * mid));
    this.ghost.rotation.set(0, wallAngle(axis), 0);
    this.ghost.scale.set(Math.max(width, 0.01), Math.max(z1 - z0, 0.01), Math.max(d1 - d0, 0.01));
    (this.ghost.material as THREE.MeshBasicMaterial).color.set(bad ? BAD_COLOUR : OK_COLOUR);
    this.ghost.visible = true;
  }

  /** The floor whose walls stand at this height, else the nearest. */
  private levelAt(height: number): Level | null {
    const levels = this.state?.plan.levels ?? [];
    const upTo = this.state?.upTo;
    const shown = upTo ? levels.slice(0, levels.findIndex((l) => l.id === upTo) + 1 || levels.length) : levels;
    let best: Level | null = shown[0] ?? null;
    for (const l of shown) if (height >= l.elevation - 0.05) best = l;
    return best;
  }

  /** Where a new door or window would go under the pointer: on the floor at that height, the wall under it. */
  private previewOpening(kind: "window" | "door", size: OpeningSize, clientX: number, clientY: number): { spot: Spot; problem: string | null } | null {
    const hit = this.solidHits(this.rayAt(clientX, clientY))[0];
    const level = hit ? this.levelAt(hit.point.y) : null;
    const spot = level ? this.spotAt(clientX, clientY, level, kind, size.width) : null;
    const axis = spot && level ? outsideAxes(level).get(spot.wallId) : undefined;
    if (!spot || !level || !axis) {
      this.ghost.visible = false;
      return null;
    }
    const problem = this.handlers.check?.({ kind: "addOpening", opening: kind, size, spot }) ?? null;
    this.showOpeningGhost(level, axis, spot.offset, size.width, size.sill, size.height, !!problem);
    return { spot, problem };
  }

  /** The block standing in for a door or window: through the wall and a little proud of both faces. */
  private showOpeningGhost(level: Level, axis: WallAxis, offset: number, width: number, sill: number, height: number, bad: boolean) {
    const t = axis.wall.thickness;
    const z0 = level.elevation + sill;
    this.showGhost(axis, offset, width, -t - 0.04, 0.04, z0, z0 + height, bad);
  }

  // ── Doors and windows ────────────────────────────────────────────────
  /** Starts a drag when the pointer goes down on a door or window. */
  private grabOpening(e: PointerEvent, id: Id, point: THREE.Vector3) {
    const level = this.state?.plan.levels.find((l) => l.openings[id]);
    const opening = level?.openings[id];
    const axis = level && opening ? outsideAxes(level).get(opening.wallId) : undefined;
    if (!level || !opening || !axis) return;
    const sill = opening.kind === "window" ? opening.sillHeight : 0;
    this.openingDrag = {
      opening,
      level,
      grab: alongWall(axis, { x: point.x, y: -point.z }) - (opening.offset + opening.width / 2),
      lift: point.y - level.elevation - sill,
      start: { x: e.clientX, y: e.clientY, id: e.pointerId },
      moved: false,
      spot: null,
      sill,
      problem: null,
    };
    this.controls.enabled = false;
    this.renderer.domElement.setPointerCapture(e.pointerId);
    this.renderer.domElement.style.cursor = "grabbing";
  }

  /** Where the pointer meets a wall's outside face: how far along it, and how high. */
  private onFace(axis: WallAxis, clientX: number, clientY: number): { s: number; z: number } | null {
    const out = outwardOf(axis);
    const a = facePoint(axis, 0);
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(new THREE.Vector3(out.x, 0, -out.y), new THREE.Vector3(a.x, 0, -a.y));
    const at = this.rayAt(clientX, clientY).ray.intersectPlane(plane, new THREE.Vector3());
    return at ? { s: alongWall(axis, { x: at.x, y: -at.z }), z: at.y } : null;
  }

  private dragOpening(e: PointerEvent) {
    const drag = this.openingDrag!;
    const o = drag.opening;
    const spot = this.spotAt(e.clientX, e.clientY, drag.level, o.kind, o.width, { from: { wallId: o.wallId, offset: o.offset }, grab: drag.grab, skip: o.id });
    const axis = spot ? outsideAxes(drag.level).get(spot.wallId) : undefined;
    if (!spot || !axis) return;
    drag.spot = spot;
    if (o.kind === "window") {
      // Windows go up and down too, in 5 cm steps, kept under the ceiling.
      const face = this.onFace(axis, e.clientX, e.clientY);
      if (face) {
        const raw = face.z - drag.level.elevation - drag.lift;
        drag.sill = Math.round(Math.min(Math.max(raw, 0), Math.max(axis.wall.height - o.height, 0)) / STEP) * STEP;
      }
    }
    const before = o.kind === "window" ? o.sillHeight : 0;
    const unchanged = spot.wallId === o.wallId && Math.abs(spot.offset - o.offset) < 1e-6 && Math.abs(drag.sill - before) < 1e-6;
    drag.problem = unchanged ? null : (this.handlers.check?.(this.openingChange(drag, spot)) ?? null);
    this.showOpeningGhost(drag.level, axis, spot.offset, o.width, drag.sill, o.height, !!drag.problem);
    this.showOutline();
  }

  private openingChange(drag: OpeningDrag, spot: Spot): PartChange {
    return { kind: "moveOpening", openingId: drag.opening.id, spot, ...(drag.opening.kind === "window" ? { sill: drag.sill } : {}) };
  }

  private endOpeningDrag(drag: OpeningDrag) {
    this.openingDrag = null;
    this.controls.enabled = this.mode !== "walk";
    this.renderer.domElement.style.cursor = "";
    if (this.renderer.domElement.hasPointerCapture(drag.start.id)) this.renderer.domElement.releasePointerCapture(drag.start.id);
    this.ghost.visible = false;
    this.handlers.select({ kind: "opening", id: drag.opening.id });
    const o = drag.opening;
    const spot = drag.spot;
    const moved = drag.moved && spot && (spot.wallId !== o.wallId || Math.abs(spot.offset - o.offset) > 1e-6 || Math.abs(drag.sill - (o.kind === "window" ? o.sillHeight : 0)) > 1e-6);
    if (moved && !drag.problem) this.handlers.commit?.(this.openingChange(drag, spot));
    this.showOutline();
  }

  private cancelOpeningDrag() {
    const drag = this.openingDrag;
    this.openingDrag = null;
    this.controls.enabled = this.mode !== "walk";
    this.renderer.domElement.style.cursor = "";
    this.ghost.visible = false;
    if (drag) this.showOutline();
  }

  // ── Drawing on the house ─────────────────────────────────────────────
  /** Starts marking out a rectangle on the outside wall under the pointer. */
  private startSketch(e: PointerEvent) {
    const hit = this.solidHits(this.rayAt(e.clientX, e.clientY))[0];
    if (!hit) return;
    const level = this.levelAt(hit.point.y);
    if (!level) return;
    const axes = outsideAxes(level);
    const own = hit.object.userData.outsideWallId as Id | undefined;
    const near = own && axes.has(own) ? { wallId: own } : nearestWall(axes, { x: hit.point.x, y: -hit.point.z }, 0.6);
    const axis = near ? axes.get(near.wallId) : undefined;
    const at = axis ? this.onFace(axis, e.clientX, e.clientY) : null;
    if (!axis || !at) return;
    const p = this.clampSketch(level, axis, at);
    this.sketch = { level, axis, from: p, to: p, start: { id: e.pointerId } };
    this.controls.enabled = false;
    this.renderer.domElement.setPointerCapture(e.pointerId);
    this.showSketch();
  }

  /** A point on the wall's face, kept on the wall and its floor, in 5 cm steps (height above the floor). */
  private clampSketch(level: Level, axis: WallAxis, at: { s: number; z: number }) {
    const step = (v: number) => Math.round(v / STEP) * STEP;
    return { s: step(Math.min(Math.max(at.s, 0), axis.length)), z: step(Math.min(Math.max(at.z - level.elevation, 0), axis.wall.height)) };
  }

  private moveSketch(e: PointerEvent) {
    const sketch = this.sketch!;
    const at = this.onFace(sketch.axis, e.clientX, e.clientY);
    if (!at) return;
    sketch.to = this.clampSketch(sketch.level, sketch.axis, at);
    this.showSketch();
  }

  private showSketch() {
    const k = this.sketch;
    if (!k) return;
    const s0 = Math.min(k.from.s, k.to.s);
    const s1 = Math.max(k.from.s, k.to.s);
    const z0 = Math.min(k.from.z, k.to.z);
    const z1 = Math.max(k.from.z, k.to.z);
    this.showGhost(k.axis, s0, s1 - s0, 0, 0.05, k.level.elevation + z0, k.level.elevation + z1, false);
  }

  private finishSketch(sketch: SketchDrag, e: PointerEvent) {
    this.controls.enabled = this.mode !== "walk";
    if (this.renderer.domElement.hasPointerCapture(sketch.start.id)) this.renderer.domElement.releasePointerCapture(sketch.start.id);
    const from = Math.min(sketch.from.s, sketch.to.s);
    const to = Math.max(sketch.from.s, sketch.to.s);
    const bottom = Math.min(sketch.from.z, sketch.to.z);
    const top = Math.max(sketch.from.z, sketch.to.z);
    this.sketch = null;
    // Too small to mean anything: a slip, not a drawing.
    if (to - from < 0.2 || top - bottom < 0.2) {
      this.ghost.visible = false;
      return;
    }
    // The rectangle stays on show until what goes there is chosen.
    this.handlers.drawn?.({ levelId: sketch.level.id, wallId: sketch.axis.wallId, from, to, bottom, top, screen: { x: e.clientX, y: e.clientY } });
  }

  private endSketch() {
    this.sketch = null;
    this.controls.enabled = this.mode !== "walk";
    this.ghost.visible = false;
  }

  /** Shows a marked-out rectangle again (after the page lays out), or hides it with null. */
  showMark(sketch: Pick<Sketch, "levelId" | "wallId" | "from" | "to" | "bottom" | "top"> | null) {
    const level = sketch ? this.state?.plan.levels.find((l) => l.id === sketch.levelId) : undefined;
    const axis = level && sketch ? outsideAxes(level).get(sketch.wallId) : undefined;
    if (!sketch || !level || !axis) {
      this.ghost.visible = false;
      return;
    }
    this.showGhost(axis, sketch.from, sketch.to - sketch.from, 0, 0.05, level.elevation + sketch.bottom, level.elevation + sketch.top, false);
  }

  /** Where on the page a point of a wall's outside face shows, for tests: `s` along it, `z` above its floor. */
  wallPointOnScreen(wallId: Id, s: number, z: number): { x: number; y: number } | null {
    const level = this.state?.plan.levels.find((l) => l.walls[wallId]);
    const axis = level ? outsideAxes(level).get(wallId) : undefined;
    if (!level || !axis) return null;
    this.camera.updateMatrixWorld();
    const f = facePoint(axis, s);
    const p = new THREE.Vector3(f.x, level.elevation + z, -f.y).project(this.camera);
    if (Math.abs(p.x) > 1 || Math.abs(p.y) > 1 || p.z > 1) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    return { x: rect.left + ((p.x + 1) / 2) * rect.width, y: rect.top + ((1 - p.y) / 2) * rect.height };
  }

  /** A point on the page where a porch, chimney or dormer shows and can be grabbed; null if it can't be seen. For tests. */
  /** Puts the camera at `eye` looking at `at`, both in plan metres (x, y) and height (z): for tests and close-up screenshots. */
  lookFrom(eye: { x: number; y: number; z: number }, at: { x: number; y: number; z: number }) {
    this.camera.position.set(eye.x, eye.z, -eye.y);
    this.controls.target.set(at.x, at.z, -at.y);
    this.controls.update();
  }

  partOnScreen(id: Id): { x: number; y: number } | null {
    const group = this.parts.get(id);
    if (!group) return null;
    this.camera.updateMatrixWorld();
    const rect = this.renderer.domElement.getBoundingClientRect();
    const meshes: THREE.Object3D[] = [];
    group.traverse((o) => o instanceof THREE.Mesh && meshes.push(o));
    for (const mesh of meshes) {
      const p = new THREE.Box3().setFromObject(mesh).getCenter(new THREE.Vector3()).project(this.camera);
      if (Math.abs(p.x) > 1 || Math.abs(p.y) > 1 || p.z > 1) continue;
      const at = { x: rect.left + ((p.x + 1) / 2) * rect.width, y: rect.top + ((1 - p.y) / 2) * rect.height };
      const hit = this.solidHits(this.rayAt(at.x, at.y))[0];
      if (hit && this.partOf(hit.object) === id) return at;
    }
    return null;
  }

  /** Hides the block `previewPart` shows. */
  endPreview() {
    if (!this.sketch) this.ghost.visible = false;
  }

  private keyDown = (e: KeyboardEvent) => {
    if (this.mode !== "walk") return;
    const k = e.key.toLowerCase();
    if (["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright"].includes(k)) {
      e.preventDefault();
      e.stopPropagation();
      this.keys.add(k);
    }
  };

  private keyUp = (e: KeyboardEvent) => this.keys.delete(e.key.toLowerCase());

  private tick = () => {
    const now = performance.now();
    const dt = Math.min((now - this.last) / 1000, 0.1);
    this.last = now;
    if (!this.active) return;
    if (this.mode === "walk") {
      const forward = (this.keys.has("w") || this.keys.has("arrowup") ? 1 : 0) - (this.keys.has("s") || this.keys.has("arrowdown") ? 1 : 0);
      const strafe = (this.keys.has("d") ? 1 : 0) - (this.keys.has("a") ? 1 : 0);
      this.walk.yaw += ((this.keys.has("arrowleft") ? 1 : 0) - (this.keys.has("arrowright") ? 1 : 0)) * dt * 1.6;
      const speed = 2.2 * dt;
      const p = this.camera.position;
      p.x += (-Math.sin(this.walk.yaw) * forward + Math.cos(this.walk.yaw) * strafe) * speed;
      p.z += (-Math.cos(this.walk.yaw) * forward - Math.sin(this.walk.yaw) * strafe) * speed;
      // Stay within the site around the house.
      const { o } = this.frame();
      p.x = Math.max(o.minX - 8, Math.min(o.maxX + 8, p.x));
      p.z = Math.max(-(o.maxY + 8), Math.min(-(o.minY - 8), p.z));
      p.y = EYE;
      this.camera.rotation.set(this.walk.pitch, this.walk.yaw, 0, "YXZ");
    } else this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this.labelRenderer.render(this.scene, this.camera);
  };

  // ── Output ───────────────────────────────────────────────────────────
  /** The current view as a PNG data URL. */
  snapshot(): string {
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement.toDataURL("image/png");
  }

  /** The house (without labels) as a binary glTF. */
  async exportGlb(): Promise<Blob> {
    const exporter = new GLTFExporter();
    const meshes = new THREE.Group();
    this.house.updateWorldMatrix(true, true);
    this.house.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      // Library models sit inside a placed, scaled group: export each mesh where it actually is.
      const copy = o.clone();
      o.matrixWorld.decompose(copy.position, copy.quaternion, copy.scale);
      meshes.add(copy);
    });
    const result = await exporter.parseAsync(meshes, { binary: true });
    return new Blob([result as ArrayBuffer], { type: "model/gltf-binary" });
  }

  dispose() {
    this.disposed = true;
    this.renderer.setAnimationLoop(null);
    const el = this.renderer.domElement;
    el.removeEventListener("pointerdown", this.pointerDown, true);
    el.removeEventListener("pointermove", this.pointerMove);
    el.removeEventListener("pointerup", this.pointerUp);
    el.removeEventListener("pointercancel", this.pointerCancel);
    el.removeEventListener("keydown", this.keyDown);
    el.removeEventListener("keyup", this.keyUp);
    this.controls.dispose();
    this.outline.dispose();
    this.ghost.geometry.dispose();
    (this.ghost.material as THREE.Material).dispose();
    clearGroup(this.house, this.textures);
    clearGroup(this.nightLights, this.textures);
    this.textures.dispose();
    disposeEnvironments(this.renderer);
    this.renderer.dispose();
    el.remove();
    this.labelRenderer.domElement.remove();
  }
}
