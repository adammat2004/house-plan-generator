import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import { CSS2DRenderer } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import { analyzeEnvelope } from "@/domain/geometry/envelope";
import { groundLevel, levelOf } from "@/domain/plan/levels";
import type { Id, PlanDocument, RoomType } from "@/domain/plan/types";
import type { ExtensionChanges } from "@/domain/commands";
import { extensionById, extensionParts, extensionReach, extensionSetback, extensionTop, openWingsOf, wholeExtension, type ExtensionParts } from "@/domain/exterior/extensions";
import { ELEMENT_LIMITS, EXTENSION_LIMITS, inRoof } from "@/domain/exterior/catalog";
import type { Ground as GardenItem, ElementKind, GroundKind, Level, NewGround, Opening } from "@/domain/plan/types";
import { roofOptions } from "@/domain/project/exterior";
import type { Appearance } from "@/domain/project/schema";
import { COLOR } from "@/design/tokens";
import { buildBuildingModel } from "./buildingModel";
import { alongWall, facePoint, isOpeningKind, nearestWall, offsetFor, OPENING_SIZE, outsideAxes, outwardOf, STEP, wallAngle, type OpeningSize, type PartKind, type Spot } from "./elementPlacement";
import { extensionFrame, extensionPoint, handledExtension, houseAxes, movedTo, nearEdge, newExtensionWidth, resized, type Grip, type Handled, type Travel } from "./extensionDrag";
import { groundHeight, groundMoved, groundResized, handledGround, newGroundAt } from "./groundDrag";
import { groundOver, groundRect, wholeRect } from "@/domain/exterior/grounds";
import { GROUND_KINDS, GROUND_LAYER } from "@/domain/exterior/catalog";
import { streetward } from "@/domain/exterior/plotLay";
import type { GroundChanges } from "@/domain/commands";
import { buildInteriors, dressingOf, roomAround, type RoomInterior } from "./interiorModel";
import { clearGlass, InteriorLook, lightGarden, sealWalls } from "./interiorLook";
import { buildInteriorScene, shutDoorsOf } from "./interiorScene";
import { InsideRoom, type InsideHandlers, type InsideState, type InsideThing } from "./insideRoom";
import { ExtensionOverlay, GRIP_AT } from "./extensionOverlay";
import { roofAt } from "./exteriorElements";
import { roofTop } from "./roofModel";
export type { OpeningSize };
import type { WallAxis } from "@/domain/geometry/walls";
import { ensureFurnitureModels, furnitureModels, furnitureModelsReady, placedItems, placementStyles } from "./furnitureAssets";
import type { HouseModel, HouseModelOptions } from "./houseModel";
import { flightsOf, roomCameraPose } from "../scene/roomCamera";
import { batch, PICK_LAYER } from "./batching";
import { Picture } from "./picture";
import { syncTrees } from "./planting";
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
/** Frames a view in a room stays still before its light is gathered. */
const HOLD = 10;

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
  /** In Exterior: something new is waiting to be put down. These walls can take it, and are lit up; a click says where. */
  placing?: { walls: readonly Id[] } | null;
  /** In Inside: the room being stood in and worked on. */
  inside?: InsideState | null;
  /** In Inside: a click on a room, seen from outside, goes into it. */
  stepIn?: boolean;
  /** Why the extension being pulled can't go further, in words; the plan shows the last place it could. */
  problem?: string | null;
}

/** What a click in the view picks. */
export type ViewerPick = { kind: "room" | "element" | "wall" | "opening" | "extension" | "wing" | "ground"; id: Id };

/** A porch, chimney or dormer moved to a spot, or a new one added there; or the same for a door or window. */
export type PartChange =
  | { kind: "move"; elementId: Id; spot: Spot }
  | { kind: "add"; element: ElementKind; width: number; spot: Spot }
  | { kind: "moveOpening"; openingId: Id; spot: Spot; sill?: number }
  | { kind: "addExtension"; width: number; spot: Spot }
  | { kind: "addGround"; ground: NewGround }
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



/** Where something carried over the house would go, and why it can't when it can't. */
export interface PlacePreview {
  /** On which wall; absent for something in the garden. */
  spot?: Spot;
  /** For a patio, driveway or garage: the whole of it, where it would lie. */
  ground?: NewGround;
  problem: string | null;
  /** For an extension: how wide it fits there. */
  width?: number;
}

export interface ViewerHandlers {
  select(pick: ViewerPick | null): void;
  /** Null when the change would be accepted, else why not. */
  check?(change: PartChange): string | null;
  /** Makes the change (a move once a drag ends). */
  commit?(change: PartChange): void;
  /** Tries an extension at another size or place; the plan shown follows. */
  tryExtension?(id: Id, changes: ExtensionChanges): void;
  /** Keeps what `tryExtension` last showed, or puts it back. */
  settleExtension?(keep: boolean): void;
  copyExtension?(id: Id): void;
  removeExtension?(id: Id): void;
  /** The same for a patio, driveway or detached garage; `settleExtension` keeps it or puts it back. */
  tryGround?(id: Id, changes: GroundChanges): void;
  copyGround?(id: Id): void;
  removeGround?(id: Id): void;
  /** While something new waits to be put down: the pointer is over this point of the page, or clicked there. */
  placeOver?(clientX: number, clientY: number): void;
  placeAt?(clientX: number, clientY: number): void;
  /** A rectangle was marked out on a wall while drawing. */
  drawn?(sketch: Sketch): void;
  /** What's done to a room while standing in it. */
  inside?: InsideHandlers;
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

/** An extension, patio, driveway or garage being moved, or resized by one of its handles. */
interface ExtensionDrag {
  /** What it is and its floor as they were when it was grabbed. */
  x: Handled;
  extension?: ExtensionParts;
  ground?: GardenItem;
  level: Level;
  grip: Grip | "move";
  /** The point grabbed, in the scene, and where on the page. */
  anchor: THREE.Vector3;
  start: { x: number; y: number; id: number };
  /** How far along its directions the pointer read at the start: a drag counts from there. */
  base: Travel | null;
  moved: boolean;
  /** What holds the pointer: a handle, or the picture. */
  holder: HTMLElement;
}

/** The apricot glow on whatever can take what's in hand. */
const OK_COLOUR = COLOR.accent;
const BAD_COLOUR = "#c2462f";
const UP = new THREE.Vector3(0, 1, 0);

const isGround = (kind: string): kind is GroundKind => (GROUND_KINDS as readonly string[]).includes(kind);

const EYE = 1.6;
/** How long the camera takes to walk round to another side, ms. */
const GLIDE = 420;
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
  private extensionDrag: ExtensionDrag | null = null;
  private readonly overlay: ExtensionOverlay;
  /** The extension each of its walls and openings is part of. */
  private extensionOf = new Map<Id, Id>();
  private readonly outline = new THREE.Box3Helper(new THREE.Box3(), OK_COLOUR);
  /** The walls lit up while something new waits to be put on one. */
  private readonly targets = new THREE.Group();
  private readonly targetMaterial = new THREE.MeshBasicMaterial({ color: OK_COLOUR, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide });
  /** A pale edge round each, so they stand out from a wall of any colour. */
  private readonly targetEdge = new THREE.LineBasicMaterial({ color: "#ffffff" });
  private readonly inside: InsideRoom;
  /** The room a click would step into, while the pointer is over it. */
  private over: Id | null = null;
  /** The camera on its way round to somewhere, and what to do once it's there. */
  private glide: { from: THREE.Spherical; to: THREE.Spherical; at: THREE.Vector3; target: THREE.Vector3; start: number } | null = null;
  private readonly ghost = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: OK_COLOUR, transparent: true, opacity: 0.35, depthWrite: false }));

  constructor(private readonly container: HTMLElement, handlers: ViewerHandlers) {
    this.handlers = handlers;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.textures.detail = !softwareRenderer(this.renderer);
    this.renderer.toneMapping = this.textures.detail ? THREE.NeutralToneMapping : THREE.ACESFilmicToneMapping;
    if (this.textures.detail) this.picture = new Picture(this.renderer);
    // Furniture models are cut by a clipping plane in the cutaway.
    this.renderer.localClippingEnabled = true;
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
    this.sun.shadow.mapSize.setScalar(this.textures.detail ? 4096 : 2048);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.02;
    // Lighter shadows read calmer, and keep the shaded side of the house legible.
    this.sun.shadow.intensity = this.shade();
    this.sun.shadow.radius = 2;
    // Drawn again only when something that casts one may have changed, not for every new view (see `redraw`).
    this.sun.shadow.autoUpdate = false;
    this.scene.add(this.hemi, this.sun, this.sun.target, this.house, this.nightLights);
    this.outline.visible = false;
    this.ghost.visible = false;
    this.ghost.renderOrder = 2;
    this.ghost.userData.noOcclusion = true;
    this.targets.userData.noOcclusion = true;
    this.targets.renderOrder = 1;
    this.scene.add(this.outline, this.ghost, this.targets);
    // Trees in the way of what's being worked on stand aside for each new view of it.
    this.controls.addEventListener("end", () => this.state?.editParts && this.showTrees());
    this.overlay = new ExtensionOverlay({
      grab: (grip, e, from) => this.grabExtension(grip, e, from),
      nudge: (along, out) => this.nudgeExtension(along, out),
      copy: ({ kind, id }) => (kind === "ground" ? handlers.copyGround?.(id) : handlers.copyExtension?.(id)),
      remove: ({ kind, id }) => (kind === "ground" ? handlers.removeGround?.(id) : handlers.removeExtension?.(id)),
    });
    this.overlay.group.userData.noOcclusion = true;
    this.scene.add(this.overlay.group);
    this.inside = new InsideRoom(
      {
        camera: this.camera,
        target: this.controls.target,
        scene: this.scene,
        house: () => this.house,
        container,
        canvas: this.renderer.domElement,
        rayAt: (x, y) => this.rayAt(x, y),
        rooms: () => this.rooms,
        plan: () => this.state?.plan ?? null,
        hold: (held) => void (this.controls.enabled = !held),
        covered: () => this.insets.right,
        redraw: () => this.redraw(),
        lift: (ids) => this.lift(ids),
        putBack: (dressing) => this.putBack(dressing),
      },
      handlers.inside ?? { pickFurniture() {}, touch() {}, enter() {}, move: () => false, add() {} },
    );

    const el = this.renderer.domElement;
    // Capturing, so a grabbed porch stops the orbit before the controls start it.
    el.addEventListener("pointerdown", this.pointerDown, true);
    el.addEventListener("pointermove", this.pointerMove);
    el.addEventListener("pointerup", this.pointerUp);
    el.addEventListener("pointercancel", this.pointerCancel);
    el.addEventListener("pointerleave", this.pointerLeave);
    el.addEventListener("wheel", this.wheel, { passive: false });
    el.addEventListener("keydown", this.keyDown);
    el.addEventListener("keyup", this.keyUp);
    el.addEventListener("blur", () => this.keys.clear());
    el.addEventListener("webglcontextrestored", () => this.redraw());
    this.resize();
    this.renderer.setAnimationLoop(this.tick);
  }

  // ── State ────────────────────────────────────────────────────────────
  update(state: ViewerState) {
    const prev = this.state;
    this.state = state;
    const { changes } = this;
    // Another change before the last one's light was gathered is shown as it comes: waiting each time would show nothing until the end.
    const settled = this.calm && !!this.look?.shown;
    const key = JSON.stringify([state.display, state.appearance, state.ground]);
    const rebuilt = !prev || prev.plan !== state.plan || prev.upTo !== state.upTo || key !== this.houseKey;
    if (rebuilt) {
      this.houseKey = key;
      this.rebuild();
      if (!prev) this.setCamera("orbit");
    }
    if (rebuilt || prev.lighting !== state.lighting || prev.shadows !== state.shadows || prev.sunAzimuth !== state.sunAzimuth || prev.north !== state.north || prev.sky !== state.sky) this.light();
    if (rebuilt || prev.selectedRoomId !== state.selectedRoomId) this.highlight();
    if (rebuilt || prev.selectedPart?.id !== state.selectedPart?.id || prev.selectedPart?.kind !== state.selectedPart?.kind || prev.editParts !== state.editParts) this.showOutline();
    if (rebuilt || prev.placing !== state.placing) {
      this.showTargets();
      this.showTrees();
    }
    this.inside.update(state.inside ?? null, rebuilt);
    // A change to the walls can leave the camera in one, or in the room next door: it goes back to where the room is seen best.
    if (rebuilt && prev && state.inside && this.mode === "interior" && this.standingIn(state.inside.roomId) === false) this.setCamera("interior", state.inside.roomId);
    if (!state.stepIn) this.pointAt(null);
    const same = prev && this.changes === changes && prev.selectedRoomId === state.selectedRoomId && prev.inside === state.inside;
    // In a room the light is gathered over many frames, and much that the viewer hears of has nothing to do with it.
    if (!this.room || !same) this.redraw(settled && !this.inside.dragging && !state.inside?.adding);
    if (prev?.problem !== state.problem) this.overlay.problem(state.problem ?? null);
    if (this.extensionDrag && !(state.editParts && (state.selectedPart?.kind === "extension" || state.selectedPart?.kind === "ground"))) this.endExtensionDrag(false);
    if (!state.editParts && this.partDrag) this.cancelPartDrag();
    if ((!state.editParts || !state.drawing) && this.sketch) this.endSketch();
    if (prev?.placing && !state.placing) this.endPreview();
    if (prev?.drawing !== state.drawing || prev?.placing !== state.placing) this.renderer.domElement.style.cursor = state.drawing || state.placing ? "crosshair" : "";
  }

  setActive(active: boolean) {
    this.active = active;
    // Sizes and handles stand over the picture, so they go when it does.
    this.labelRenderer.domElement.style.visibility = active ? "" : "hidden";
    if (!active) return;
    this.last = performance.now();
    this.redraw();
  }

  /** Widths covered by panels on the left and right; the view is centred in what's left. */
  private insets = { left: 0, right: 0, top: 0, bottom: 0 };

  setInsets(left: number, right: number, top = 0, bottom = 0) {
    if (left === this.insets.left && right === this.insets.right && top === this.insets.top && bottom === this.insets.bottom) return;
    this.insets = { left, right, top, bottom };
    this.resize();
  }

  resize() {
    const w = Math.max(this.container.clientWidth, 1);
    const h = Math.max(this.container.clientHeight, 1);
    const size = this.renderer.getSize(new THREE.Vector2());
    const resized = size.x !== w || size.y !== h;
    if (resized) {
      this.renderer.setSize(w, h);
      this.labelRenderer.setSize(w, h);
    }
    this.redraw();
    this.camera.aspect = w / h;
    // Shift the picture left by half the covered width, and up by half the covered height, so the house sits in the visible part.
    const shift = Math.max(-w / 4, Math.min((this.insets.right - this.insets.left) / 2, w / 4));
    const lift = Math.max(-h / 4, Math.min((this.insets.bottom - this.insets.top) / 2, h / 4));
    if (shift !== 0 || lift !== 0) this.camera.setViewOffset(w, h, shift, lift, w, h);
    else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
    // A canvas of a new size is blank, and would be seen so until the next frame.
    if (resized && this.active && this.model) this.draw();
  }

  // ── Building ─────────────────────────────────────────────────────────
  private rebuild() {
    const state = this.state!;
    // The old house is freed once the new one has been drawn: freed first, its shaders would go with it and be compiled again.
    const old = new THREE.Group();
    for (const child of [...this.house.children]) old.add(child);
    this.stale.push(old);
    // With nothing being drawn they mustn't pile up.
    while (this.stale.length > 3) clearGroup(this.stale.shift()!, this.textures);
    const options = { ...state.display, ...roofOptions(state.appearance), upTo: state.upTo };
    let model: ReturnType<typeof buildBuildingModel>;
    try {
      model = buildBuildingModel(state.plan, options);
    } catch (error) {
      // The roof is the fragile part (polygon unions); the house still shows without it.
      console.warn("The roof couldn't be built, so the house is shown without it.", error);
      model = buildBuildingModel(state.plan, { ...options, roof: false });
    }
    this.model = model;
    this.floors = buildHouse(this.house, model, { appearance: state.appearance, ground: state.ground, landscape: state.display.landscape, labels: true, moving: !!this.extensionDrag }, this.textures, furnitureModels);
    this.dressRooms(model);
    this.groupParts();
    batch(this.house, this.loose);
    this.extensionOf.clear();
    for (const level of state.plan.levels) {
      for (const x of extensionParts(level)) for (const id of [x.frontWallId, x.sideAId, x.sideBId]) this.extensionOf.set(id, x.extension.base ?? x.extension.id);
      for (const o of Object.values(level.openings)) if (this.extensionOf.has(o.wallId)) this.extensionOf.set(o.id, this.extensionOf.get(o.wallId)!);
    }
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
          this.inside.update(this.state?.inside ?? null, true);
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
    else if (pick?.kind === "wing") {
      const found = this.state && openWingsOf(this.state.plan.levels).find((w) => w.wing.wallId === pick.id);
      if (found) {
        const { rect } = found.wing;
        const roof = this.roofTopOver(rect);
        box.set(new THREE.Vector3(rect.minX, found.level.elevation, -rect.maxY), new THREE.Vector3(rect.maxX, Math.max(roof, found.level.elevation + found.level.defaultWallHeight), -rect.minY));
      }
    }
    const extension = pick?.kind === "extension" ? extensionById(this.state!.plan.levels[0], pick.id) : undefined;
    const garden = pick?.kind === "ground" ? this.state!.plan.levels[0].grounds?.[pick.id] : undefined;
    // Trees step out of the way of what's being worked on.
    this.showTrees();
    const handled = extension ? handledExtension(extension, extensionTop(this.state!.plan, extension.extension.id)) : garden ? handledGround(this.state!.plan.levels[0], garden) : null;
    this.overlay.show(handled, handled ? this.roofTopOf(handled.id) : 0);
    if (!box.isEmpty()) box.expandByScalar(0.04);
    (this.outline.material as THREE.LineBasicMaterial).color.set(drag?.problem || (this.openingDrag?.moved && this.openingDrag.problem) ? BAD_COLOUR : OK_COLOUR);
    this.outline.visible = !box.isEmpty();
    this.redraw();
  }

  /**
   * Trees all stand aside for the extension or part of the garden being worked
   * on; those between the camera and the house do for a square-on view of it,
   * and while something on it is picked or waiting to be put there.
   */
  private showTrees() {
    const kind = this.state?.editParts ? this.state.selectedPart?.kind : undefined;
    const any = kind !== "extension" && kind !== "ground";
    const clear = this.mode === "front" || this.mode === "back" || this.mode === "side" || !!kind || !!this.state?.placing;
    const { o, c } = this.frame();
    // Which way the view comes from, and half the width of the house seen that way.
    const from = this.camera.position.clone().sub(c).setY(0).normalize();
    const half = (Math.abs(from.z) * (o.maxX - o.minX) + Math.abs(from.x) * (o.maxY - o.minY)) / 2 + 1;
    let changed = false;
    for (const tree of this.house.children) {
      if (!tree.userData.tree) continue;
      const { x, z } = tree.position;
      const [dx, dz] = [x - c.x, z - c.z];
      const between = dx * from.x + dz * from.z > 0 && Math.abs(dx * from.z - dz * from.x) < half;
      const show = any && !(clear && between);
      if (show === tree.visible) continue;
      tree.visible = show;
      changed = true;
    }
    if (!changed) return;
    syncTrees(this.house);
    this.redraw();
  }

  /** Lights up the walls that can take what's waiting to be put on one. */
  private showTargets() {
    for (const child of [...this.targets.children]) {
      this.targets.remove(child);
      child.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    }
    this.redraw();
    if (!this.state?.placing) return;
    for (const id of this.state.placing.walls) {
      const at = this.wallAxis(id);
      if (!at) continue;
      const { axis, level } = at;
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(axis.length, axis.wall.height), this.targetMaterial);
      const out = outwardOf(axis);
      const face = facePoint(axis, axis.length / 2);
      mesh.position.set(face.x + out.x * 0.05, level.elevation + axis.wall.height / 2, -(face.y + out.y * 0.05));
      mesh.rotation.y = wallAngle(axis);
      mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry), this.targetEdge));
      this.targets.add(mesh);
    }
  }

  private wallAxis(wallId: Id): { axis: WallAxis; level: Level } | null {
    const level = this.state?.plan.levels.find((l) => l.walls[wallId]);
    const axis = level ? outsideAxes(level).get(wallId) : undefined;
    return level && axis ? { axis, level } : null;
  }

  /** The highest point of an extension's, wing's or detached garage's own roof. */
  private roofTopOf(id: Id): number {
    const boxes = (this.model?.boxes ?? []).filter((b) => b.section?.id === id || b.groundId === id).map((b) => b.z0 + b.height);
    const roofs = [...(this.model?.roofs ?? []).filter((p) => p.section?.id === id), ...(this.model?.elementRoofs ?? []).filter((p) => p.groundId === id)];
    const thing = this.model?.things?.find((g) => g.id === id);
    return Math.max(0, roofs.length ? roofTop(roofs) : 0, ...boxes, thing ? groundHeight(thing) : 0);
  }

  /** The highest the roof gets over a rectangle, near enough for an outline round it. */
  private roofTopOver(r: { minX: number; maxX: number; minY: number; maxY: number }): number {
    let top = 0;
    for (let i = 0; i <= 8; i++) for (let j = 0; j <= 8; j++) top = Math.max(top, roofAt(this.model?.roofs ?? [], { x: r.minX + ((r.maxX - r.minX) * i) / 8, y: r.minY + ((r.maxY - r.minY) * j) / 8 }) ?? 0);
    return top;
  }

  /** How dark the sun's shadows are outside: nearly full under the real sky, which fills them itself. */
  private shade(): number {
    return this.textures.detail ? 0.92 : 0.7;
  }

  private light() {
    applyLighting(this, this.model, this.state!, this.textures);
    this.lightInside();
  }

  private highlight() {
    const id = this.state?.selectedRoomId ?? null;
    for (const mesh of this.floors) {
      const material = mesh.material as THREE.MeshStandardMaterial;
      // Standing in it there's no telling it apart to do, and the tint would spoil its floor.
      const selected = (mesh.userData.roomId === id || mesh.userData.roomId === this.over) && this.mode !== "interior" && this.mode !== "walk";
      material.emissive.set(selected ? COLOR.accent : "#000000");
      material.emissiveIntensity = selected ? 0.35 : 0;
    }
  }

  // ── Cameras ──────────────────────────────────────────────────────────
  private frame() {
    const o = { ...(this.model?.outside ?? { minX: -5, minY: -5, maxX: 5, maxY: 5 }) };
    // A garage or garden room standing apart is part of the picture, and so is a pool.
    for (const g of Object.values(this.state?.plan.levels[0].grounds ?? {})) {
      if (GROUND_LAYER[g.kind] !== "building" && g.kind !== "carport" && g.kind !== "pool") continue;
      const r = wholeRect(g);
      Object.assign(o, { minX: Math.min(o.minX, r.minX), minY: Math.min(o.minY, r.minY), maxX: Math.max(o.maxX, r.maxX), maxY: Math.max(o.maxY, r.maxY) });
    }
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
  private pose(mode: CameraMode, roomId?: Id | null): { position: THREE.Vector3; target: THREE.Vector3; fov?: number } {
    const { o, c, size, extra } = this.frame();
    if (mode === "aerial") return { position: new THREE.Vector3(c.x + size * 0.15, size * 1.9 + extra, c.z + size * 0.55), target: c.clone() };
    if (mode === "interior") {
      const room = this.interiorRoom(roomId);
      const level = room && this.state ? levelOf(this.state.plan, room.roomId) : undefined;
      const view = room && level ? roomCameraPose(level, room.roomId, this.camera.aspect || 1.5, flightsOf(this.state!.plan, level.id)) : null;
      if (view) {
        const z = room!.z ?? 0;
        return { position: new THREE.Vector3(view.eye.x, view.eye.z + z, -view.eye.y), target: new THREE.Vector3(view.target.x, view.target.z + z, -view.target.y), fov: view.vfov };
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
      return this.squarePose(mode === "back" ? back : mode === "front" ? [-back[0], -back[1]] : [back[1], -back[0]]);
    }
    if (mode === "exterior") {
      // From the garden, across the rear corner.
      const rear = this.rearSide();
      const dir = { north: [0.45, 1], south: [-0.45, -1], east: [1, -0.45], west: [-1, 0.45] }[rear];
      return { position: new THREE.Vector3(c.x + dir[0] * size * 1.7, 3.2 + extra * 0.6, c.z - dir[1] * size * 1.7), target: new THREE.Vector3(c.x, 1.2 + extra / 2, c.z) };
    }
    return { position: new THREE.Vector3(c.x + size * 0.85, size * 1.05 + extra * 0.6, c.z + size * 1.25), target: new THREE.Vector3(c.x, 0.6 + extra / 2, c.z) };
  }

  /** Square on to the house from this side of it (a plan direction). */
  private squarePose(dir: number[]): { position: THREE.Vector3; target: THREE.Vector3 } {
    const { o, c, size, extra } = this.frame();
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

  /** Further back from a view of the whole house by as much as the bars over and under it cover, so it fits between them. */
  private clearOfBars({ position, target }: { position: THREE.Vector3; target: THREE.Vector3 }) {
    const h = Math.max(this.container.clientHeight, 1);
    const k = Math.min(h / Math.max(h - this.insets.top - this.insets.bottom, h / 2), 1.6);
    return { position: position.clone().sub(target).multiplyScalar(k).add(target), target };
  }

  /** Walks the camera round to look at `target` from `position`: at once for anyone who'd rather nothing moved. */
  private glideTo(position: THREE.Vector3, target: THREE.Vector3) {
    const from = new THREE.Spherical().setFromVector3(this.camera.position.clone().sub(this.controls.target));
    const to = new THREE.Spherical().setFromVector3(position.clone().sub(target));
    // The short way round.
    to.theta = from.theta + THREE.MathUtils.euclideanModulo(to.theta - from.theta + Math.PI, Math.PI * 2) - Math.PI;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.glide = { from, to, at: this.controls.target.clone(), target: target.clone(), start: still ? -Infinity : performance.now() };
    this.stepGlide(performance.now());
  }

  private stepGlide(now: number) {
    const g = this.glide;
    if (!g) return;
    const t = Math.min((now - g.start) / GLIDE, 1);
    const k = 1 - (1 - t) ** 3;
    const mix = (a: number, b: number) => a + (b - a) * k;
    this.controls.target.lerpVectors(g.at, g.target, k);
    this.camera.position.setFromSpherical(new THREE.Spherical(mix(g.from.radius, g.to.radius), mix(g.from.phi, g.to.phi), mix(g.from.theta, g.to.theta))).add(this.controls.target);
    if (t < 1) return;
    this.glide = null;
    this.showTrees();
  }

  /** Turns the view a quarter of the way round the house: 1 to see the side on the right, -1 the left. */
  turn(way: 1 | -1) {
    // Pressed again on the way, it goes on from where it was heading.
    const target = this.glide?.target.clone() ?? this.controls.target.clone();
    const heading = this.glide?.to.clone() ?? new THREE.Spherical().setFromVector3(this.camera.position.clone().sub(target));
    heading.theta += (way * Math.PI) / 2;
    this.glideTo(new THREE.Vector3().setFromSpherical(heading).add(target), target);
  }

  /** The house has been turned clockwise on its plot: the view goes with the plot, so it's the house that's seen to turn. */
  spin(degrees: number) {
    const { c } = this.frame();
    const by = THREE.MathUtils.degToRad(degrees);
    this.glide = null;
    for (const p of [this.camera.position, this.controls.target]) p.sub(c).applyAxisAngle(UP, by).add(c);
    this.controls.update();
    this.redraw();
  }

  /** Looks down on the whole plot from over the street. */
  showPlot() {
    const site = this.model?.site;
    if (!site) return;
    const { lay, plot } = site;
    const [w, h] = [this.container.clientWidth, this.container.clientHeight].map((v) => Math.max(v, 1));
    const clear = { x: Math.max(w - this.insets.left - this.insets.right, w / 3) / w, y: Math.max(h - this.insets.top - this.insets.bottom, h / 3) / h };
    const half = Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2);
    const across = Math.max(lay.plot.maxX - lay.plot.minX, lay.plot.maxY - lay.plot.minY) / 2 + 3;
    const away = Math.min(Math.max(across / (half * clear.y), across / (half * this.camera.aspect * clear.x)), 110);
    const target = new THREE.Vector3((plot.minX + plot.maxX) / 2, 0, -(plot.minY + plot.maxY) / 2);
    const street = streetward(lay);
    this.glideTo(new THREE.Vector3(street.x, 1.5, -street.y).normalize().multiplyScalar(away).add(target), target);
  }

  /** Whether the view looks at the outside of a wall, near enough to click on it. */
  private faces(wallId: Id): boolean {
    const at = this.wallAxis(wallId);
    if (!at) return false;
    const out = outwardOf(at.axis);
    const from = this.camera.position.clone().sub(this.controls.target).setY(0).normalize();
    return from.x * out.x - from.z * out.y > 0.35;
  }

  /** Goes round to the first of these walls, unless one is in view already. */
  faceWalls(walls: readonly Id[]) {
    if (!walls.length || walls.some((id) => this.faces(id))) return;
    const at = this.wallAxis(walls[0]);
    if (!at) return;
    const out = outwardOf(at.axis);
    const { position, target } = this.clearOfBars(this.squarePose([out.x, out.y]));
    // From a little to one side and above, where what stands out from a wall shows.
    const from = position.sub(target).applyAxisAngle(UP, 0.35);
    from.y += from.length() * 0.18;
    this.glideTo(from.add(target), target);
  }

  setCamera(mode: CameraMode, roomId?: Id | null) {
    // Going through a door, or in or out of a room, the new view comes up out of the dark.
    if ((mode === "interior" || this.mode === "interior") && this.state?.inside !== undefined && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) this.renderer.domElement.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 320, easing: "ease-out" });
    this.mode = mode;
    this.glide = null;
    this.keys.clear();
    this.pointAt(null);
    // Wider lens inside, as a person would see the room.
    const { fov, ...pose } = this.pose(mode === "pan" ? "orbit" : mode, roomId);
    const { position, target } = mode === "interior" || mode === "walk" ? pose : this.clearOfBars(pose);
    this.camera.fov = mode === "interior" ? Math.max(48, Math.min(68, fov ?? 68)) : mode === "walk" ? 68 : 45;
    this.camera.updateProjectionMatrix();
    this.camera.position.copy(position);
    // In a room, dragging looks round from where you stand: the view turns about a point just ahead of
    // the eye, the picture following the hand. Turning about the far wall would swing it through the others.
    const inside = mode === "interior";
    if (inside) target.sub(position).normalize().multiplyScalar(0.02).add(position);
    this.controls.target.copy(target);
    this.controls.rotateSpeed = inside ? -0.35 : 1;
    this.controls.enableZoom = this.controls.enablePan = !inside;
    this.controls.minPolarAngle = inside ? Math.PI * 0.25 : 0;
    this.controls.maxPolarAngle = Math.PI * (inside ? 0.75 : 0.495);
    this.controls.enabled = mode !== "walk";
    this.controls.mouseButtons = {
      LEFT: mode === "pan" ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: mode === "pan" ? THREE.MOUSE.ROTATE : THREE.MOUSE.PAN,
    };
    this.controls.minDistance = inside ? 0 : 2;
    this.controls.maxDistance = 120;
    this.showTrees();
    this.camera.lookAt(target);
    if (mode === "walk") {
      const d = target.clone().sub(position);
      this.walk = { yaw: Math.atan2(-d.x, -d.z), pitch: -0.05 };
      this.renderer.domElement.focus();
    }
    // The keys step about the room, so they go to it.
    if (inside && this.state?.inside) this.renderer.domElement.focus({ preventScroll: true });
    this.controls.update();
    this.revealing = mode !== "walk" && !inside;
    if (this.state) {
      this.light();
      this.highlight();
    }
  }

  /** The next frame brings every handle of what's picked in the garden out from under the panels. */
  private revealing = false;

  /** Makes sure what's picked in the garden can be worked on: see `showHandles`. */
  reveal() {
    this.revealing = true;
  }

  /** The part of the view no bar or panel lies over, in its own pixels. */
  private clearView(): { left: number; right: number; top: number; bottom: number } {
    const box = this.container.getBoundingClientRect();
    const view = { left: 0, right: box.width, top: 0, bottom: box.height };
    for (const el of document.querySelectorAll<HTMLElement>("[data-chrome]")) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || r.right <= box.left || r.left >= box.right || r.bottom <= box.top || r.top >= box.bottom) continue;
      if (el.dataset.chrome === "left") view.left = Math.max(view.left, r.right - box.left);
      else if (el.dataset.chrome === "right") view.right = Math.min(view.right, r.left - box.left);
      else if (el.dataset.chrome === "top") view.top = Math.max(view.top, r.bottom - box.top);
      else if (el.dataset.chrome === "bottom") view.bottom = Math.min(view.bottom, r.top - box.top);
    }
    return view;
  }

  /**
   * Steps the camera back and across, looking the same way, until every handle
   * of the patio, driveway or garage picked stands clear of the bars and panels.
   * A view that shows them all already is left alone.
   */
  private showHandles() {
    const x = this.overlay.showing;
    if (x?.kind !== "ground" || this.extensionDrag) return;
    const EDGE = 28;
    const view = this.clearView();
    const [w, h] = [Math.max(this.container.clientWidth, 1), Math.max(this.container.clientHeight, 1)];
    // Its little bar stands above it, so more is kept clear at the top.
    const room = { left: view.left + EDGE, right: view.right - EDGE, top: view.top + EDGE + 60, bottom: view.bottom - EDGE };
    if (room.right - room.left < 80 || room.bottom - room.top < 80) return;
    const points = Object.values(GRIP_AT).map(([along, out]) => extensionPoint(x, along, out)).map((p) => new THREE.Vector3(p.x, 0, -p.y));
    if (x.height > 1) points.push(...points.map((p) => p.clone().setY(this.roofTopOf(x.id))));
    const middle = new THREE.Box3().setFromPoints(points).getCenter(new THREE.Vector3());
    const [across, up, ahead] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    const shift = (by: THREE.Vector3) => {
      this.camera.position.add(by);
      this.controls.target.add(by);
    };
    if (this.mode === "exterior") {
      // From eye height the hedge hides what lies on the ground, and its handles bunch together: look down on it.
      const from = this.camera.position.clone().sub(this.controls.target);
      this.camera.position.y = Math.max(this.camera.position.y, this.controls.target.y + Math.hypot(from.x, from.z) * Math.tan(THREE.MathUtils.degToRad(32)));
      this.camera.lookAt(this.controls.target);
    }
    for (let i = 0; i < 30; i++) {
      this.camera.updateMatrixWorld();
      this.camera.matrixWorld.extractBasis(across, up, ahead);
      ahead.negate();
      const nearest = Math.min(...points.map((p) => p.clone().sub(this.camera.position).dot(ahead)));
      if (nearest < 2) {
        this.camera.position.addScaledVector(ahead, nearest - 4);
        continue;
      }
      const seen = points.map((p) => p.clone().project(this.camera)).map((p) => ({ x: ((p.x + 1) / 2) * w, y: ((1 - p.y) / 2) * h }));
      const [x0, x1] = [Math.min(...seen.map((p) => p.x)), Math.max(...seen.map((p) => p.x))];
      const [y0, y1] = [Math.min(...seen.map((p) => p.y)), Math.max(...seen.map((p) => p.y))];
      const depth = middle.clone().sub(this.camera.position).dot(ahead);
      const over = Math.max((x1 - x0) / (room.right - room.left), (y1 - y0) / (room.bottom - room.top));
      if (over > 1) {
        this.camera.position.addScaledVector(ahead, -depth * Math.max(0.03, over - 1));
        continue;
      }
      const dx = x0 < room.left ? room.left - x0 : x1 > room.right ? room.right - x1 : 0;
      const dy = y0 < room.top ? room.top - y0 : y1 > room.bottom ? room.bottom - y1 : 0;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) break;
      const perPixel = (2 * depth * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2)) / h;
      shift(across.clone().multiplyScalar(-dx * perPixel).addScaledVector(up, dy * perPixel));
    }
    this.controls.update();
  }

  // ── Input ────────────────────────────────────────────────────────────
  private pointerDown = (e: PointerEvent) => {
    this.down = { x: e.clientX, y: e.clientY, id: e.pointerId };
    this.glide = null;
    if (this.state?.placing) return;
    if (this.inside.active) {
      this.inside.down(e);
      return;
    }
    if (this.mode === "walk") this.renderer.domElement.setPointerCapture(e.pointerId);
    else if (this.state?.editParts && e.button === 0 && !this.partDrag && !this.openingDrag && !this.extensionDrag) {
      if (this.state.drawing) this.startSketch(e);
      else this.grabPart(e);
    }
  };

  private pointerMove = (e: PointerEvent) => {
    if (this.inside.active) return this.inside.move(e);
    if (this.state?.stepIn && this.mode !== "walk") {
      const over = e.buttons === 0 && e.pointerType !== "touch" ? (this.rayAt(e.clientX, e.clientY).intersectObjects(this.floors, false)[0]?.object.userData.roomId as Id | undefined) : undefined;
      return this.pointAt(over ?? null, e);
    }
    if (this.extensionDrag?.start.id === e.pointerId) return this.pullExtension(e);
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
    if (this.state?.placing) {
      if (e.buttons === 0) this.handlers.placeOver?.(e.clientX, e.clientY);
      return;
    }
    if (this.state?.editParts && !this.state.drawing && this.mode !== "walk" && e.buttons === 0) {
      // Porches, chimneys, dormers, doors and windows can be grabbed.
      const hit = this.pickHits(this.rayAt(e.clientX, e.clientY))[0];
      const extension = hit && !this.partOf(hit.object) ? this.extensionAt(hit.object) : null;
      const garden = hit ? this.groundOf(hit.object) : null;
      const picked = this.state.selectedPart;
      this.renderer.domElement.style.cursor =
        (extension && picked?.kind === "extension" && picked.id === extension) || (garden && picked?.id === garden)
          ? "move"
          : garden || (extension && !this.within(extension))
            ? "pointer"
            : hit && (this.partOf(hit.object) || hit.object.userData.openingId)
              ? "grab"
              : "";
    }
    if (this.mode !== "walk" || !this.down || this.down.id !== e.pointerId) return;
    this.walk.yaw -= e.movementX * 0.005;
    this.walk.pitch = Math.max(-1.2, Math.min(1.2, this.walk.pitch - e.movementY * 0.005));
  };

  private pointerUp = (e: PointerEvent) => {
    const d = this.down;
    this.down = null;
    if (this.inside.active) {
      if (!this.inside.up(e) && d && e.button === 0 && Math.hypot(e.clientX - d.x, e.clientY - d.y) <= 4) this.inside.click(e);
      return;
    }
    const pulled = this.extensionDrag;
    if (pulled?.start.id === e.pointerId) {
      this.endExtensionDrag(true);
      // Held still, it was a click on the extension already picked: that goes on to the wall, door or window under it.
      if (!pulled.moved) this.pickOutside(this.rayAt(e.clientX, e.clientY));
      return;
    }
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
    if (this.state?.placing) return this.handlers.placeAt?.(e.clientX, e.clientY);
    const ray = this.rayAt(e.clientX, e.clientY);
    if (this.state?.editParts) {
      this.pickOutside(ray);
      return;
    }
    // A click, not a drag: pick the room under the pointer.
    const hit = ray.intersectObjects(this.floors, false)[0];
    const roomId = hit?.object.userData.roomId as Id | undefined;
    this.handlers.select(roomId ? { kind: "room", id: roomId } : null);
  };

  /**
   * A click in Exterior picks a porch, chimney or dormer, an extension (then,
   * clicked again, its walls, doors and windows), a door or window, an outside
   * wall, or a wing by its roof; anything else picks the whole house.
   */
  private pickOutside(ray: THREE.Raycaster) {
    const hit = this.pickHits(ray)[0];
    if (!hit) return this.handlers.select(null);
    const { openingId, outsideWallId, roof } = hit.object.userData as { openingId?: Id; outsideWallId?: Id; roof?: boolean };
    const element = this.partOf(hit.object);
    if (element) return this.handlers.select({ kind: "element", id: element });
    const garden = this.groundOf(hit.object);
    if (garden) return this.handlers.select({ kind: "ground", id: garden });
    const extension = this.extensionAt(hit.object);
    if (extension && (roof || !this.within(extension))) return this.handlers.select({ kind: "extension", id: extension });
    if (openingId) return this.handlers.select({ kind: "opening", id: openingId });
    if (outsideWallId) return this.handlers.select({ kind: "wall", id: outsideWallId });
    const wing = roof ? this.wingAt(hit.point) : null;
    this.handlers.select(wing ? { kind: "wing", id: wing } : null);
  }

  /** The extension a mesh is part of: a wall of it, a door or window in one, or its roof. */
  private extensionAt(o: THREE.Object3D): Id | null {
    const { section, openingId, outsideWallId } = o.userData as { section?: { kind: string; id: Id }; openingId?: Id; outsideWallId?: Id };
    if (section) return section.kind === "extension" ? section.id : null;
    return this.extensionOf.get(outsideWallId ?? openingId ?? "") ?? null;
  }

  /** Whether what's picked is this extension or something on it. */
  private within(extensionId: Id): boolean {
    const pick = this.state?.selectedPart;
    return !!pick && (pick.id === extensionId || this.extensionOf.get(pick.id) === extensionId);
  }

  /** The wing under a point of the roof. */
  private wingAt(p: THREE.Vector3): Id | null {
    const over = openWingsOf(this.state?.plan.levels ?? []).find(({ level, wing: { rect: r } }) => p.y > level.elevation + 1 && p.x >= r.minX && p.x <= r.maxX && -p.z >= r.minY && -p.z <= r.maxY);
    return over?.wing.wallId ?? null;
  }

  /** Lights up the room a click would step into, and says so. */
  private pointAt(roomId: Id | null, e?: PointerEvent) {
    const name = roomId && this.state ? levelOf(this.state.plan, roomId)?.rooms[roomId]?.name : undefined;
    if (roomId || this.over) this.inside.say(name ? `Step inside ${name}` : null, e);
    if (roomId === this.over) return;
    this.over = roomId;
    this.renderer.domElement.style.cursor = roomId ? "pointer" : "";
    this.highlight();
  }

  /** Whether the camera stands in this room; undefined when the room isn't in the house shown. */
  private standingIn(roomId: Id): boolean | undefined {
    if (!this.rooms.some((r) => r.roomId === roomId)) return undefined;
    const p = this.camera.position;
    return roomAround(this.rooms, { x: p.x, y: -p.z }, p.y)?.roomId === roomId;
  }

  /** A point on the page where a click in a room would land on this, for tests. */
  insideOnScreen(thing: InsideThing) {
    this.camera.updateMatrixWorld();
    return this.inside.onScreen(thing);
  }

  /** Which way the view looks, in quarter turns anticlockwise from up the plan. */
  facing(): 0 | 1 | 2 | 3 {
    const way = this.controls.target.clone().sub(this.camera.position);
    return THREE.MathUtils.euclideanModulo(Math.round(Math.atan2(-way.x, -way.z) / (Math.PI / 2)), 4) as 0 | 1 | 2 | 3;
  }

  private pointerLeave = () => {
    if (this.inside.active && !this.inside.dragging) this.inside.leave();
    this.pointAt(null);
    if (this.state?.placing) this.endPreview();
  };

  private pointerCancel = () => {
    this.down = null;
    this.inside.letGo();
    if (this.extensionDrag) this.endExtensionDrag(false);
    if (this.partDrag) this.cancelPartDrag();
    if (this.openingDrag) this.cancelOpeningDrag();
    if (this.sketch) this.endSketch();
  };

  // ── Porches, chimneys and dormers ────────────────────────────────────
  private rayAt(clientX: number, clientY: number) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.layers.enable(PICK_LAYER);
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
      return !material?.transparent || !!h.object.userData.openingId || !!this.partOf(h.object);
    });
  }

  /** The element a mesh belongs to, if any. */
  private partOf(o: THREE.Object3D): Id | null {
    for (let p: THREE.Object3D | null = o; p && p !== this.house; p = p.parent) if (p.userData.elementId) return p.userData.elementId as Id;
    return null;
  }

  /** The patio, driveway or garage a mesh belongs to, if any. */
  private groundOf(o: THREE.Object3D): Id | null {
    for (let p: THREE.Object3D | null = o; p && p !== this.house; p = p.parent) if (p.userData.groundId) return p.userData.groundId as Id;
    return null;
  }

  private levelOfElement(id: Id): Level | null {
    return this.state?.plan.levels.find((l) => l.elements?.[id]) ?? null;
  }

  /** Starts a drag when the pointer goes down on a porch, chimney or dormer. */
  private grabPart(e: PointerEvent) {
    const hit = this.pickHits(this.rayAt(e.clientX, e.clientY))[0];
    const garden = hit ? this.groundOf(hit.object) : null;
    if (garden) {
      if (this.state?.selectedPart?.id === garden) this.grabExtension("move", e, this.renderer.domElement, hit!.point);
      return;
    }
    const extension = hit && !this.partOf(hit.object) ? this.extensionAt(hit.object) : null;
    if (extension) {
      const picked = this.state?.selectedPart;
      if (picked?.kind === "extension" && picked.id === extension) return this.grabExtension("move", e, this.renderer.domElement, hit!.point);
      // Not picked yet: a click will pick it, and a drag still turns the view.
      if (!this.within(extension)) return;
    }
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
    this.redraw();
  }

  /**
   * Shows where a new porch, chimney or dormer would go with the pointer at
   * this point of the page, as a see-through block, green or red; null when
   * it's not over the house.
   */
  previewPart(kind: PartKind | GroundKind | "extension", clientX: number, clientY: number, size?: OpeningSize): PlacePreview | null {
    const plan = this.state?.plan;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const inside = clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom;
    if (kind === "extension") return inside && plan ? this.previewExtension(clientX, clientY) : (this.endPreview(), null);
    if (isGround(kind)) return inside && plan ? this.previewGround(kind, clientX, clientY) : (this.endPreview(), null);
    if (isOpeningKind(kind)) return inside && plan ? this.previewOpening(kind, size ?? OPENING_SIZE[kind], clientX, clientY) : (this.endPreview(), null);
    const level = plan ? (inRoof(kind) ? plan.levels[plan.levels.length - 1] : kind === "balcony" ? this.upperLevelAt(clientX, clientY) : plan.levels[0]) : null;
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
          : kind === "balcony"
            ? [0, ELEMENT_LIMITS.balcony.depth.default, z - 0.18, z + 1.05]
            : kind === "dormer"
              ? [-1.6, -0.3, wallTop - 0.2, wallTop + 1.4]
              : [-0.5 - ELEMENT_LIMITS[kind].depth.default * 0.8, -0.5, wallTop, wallTop + (this.model?.roofs?.length ? 1.6 : 0.6)];
    this.showGhost(axis, spot.offset, width, d0, d1, z0, z1, !!problem);
    return { spot, problem };
  }

  /** The upper floor under the pointer, for a balcony; the first floor where it's over the ground floor, and the ground floor in a house with no other. */
  private upperLevelAt(clientX: number, clientY: number): Level | null {
    const levels = this.state?.plan.levels ?? [];
    const hit = this.solidHits(this.rayAt(clientX, clientY))[0];
    const level = hit ? this.levelAt(hit.point.y) : null;
    return level && level !== levels[0] ? level : (levels[1] ?? levels[0] ?? null);
  }

  /** Where a new patio, driveway or garage would lie with the pointer here: its middle on the ground under it. */
  private previewGround(kind: GroundKind, clientX: number, clientY: number): PlacePreview | null {
    const level = this.state!.plan.levels[0];
    const at = this.rayAt(clientX, clientY).ray.intersectPlane(new THREE.Plane(UP, 0), new THREE.Vector3());
    const ground = at && at.distanceTo(this.camera.position) < 150 ? newGroundAt(level, kind, { x: at.x, y: -at.z }, this.state!.display.site) : null;
    if (!ground) {
      this.ghost.visible = false;
      return null;
    }
    const problem = this.handlers.check?.({ kind: "addGround", ground }) ?? null;
    const r = groundRect(ground);
    const height = Math.max(0.1, groundHeight(ground));
    this.ghost.position.set((r.minX + r.maxX) / 2, height / 2 + 0.02, -(r.minY + r.maxY) / 2);
    this.ghost.rotation.set(0, 0, 0);
    this.ghost.scale.set(r.maxX - r.minX, height, r.maxY - r.minY);
    (this.ghost.material as THREE.MeshBasicMaterial).color.set(problem ? BAD_COLOUR : OK_COLOUR);
    this.ghost.visible = true;
    return { ground, problem };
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

  // ── Extensions, patios, driveways and garages ────────────────────────
  /** Takes hold of what's picked: by a handle, or anywhere on it (or by its bar) to move it. */
  private grabExtension(grip: Grip | "move", e: PointerEvent, holder: HTMLElement, at?: THREE.Vector3) {
    const x = this.overlay.showing;
    const level = this.state?.plan.levels[0];
    if (!x || !level || e.button !== 0 || this.extensionDrag) return;
    const spot = grip === "move" ? null : GRIP_AT[grip];
    const p = extensionPoint(x, spot?.[0] ?? 0.5, spot?.[1] ?? 0.5);
    const anchor = at ?? new THREE.Vector3(p.x, spot ? spot[2] * x.height : this.roofTopOf(x.id) + 0.5, -p.y);
    this.extensionDrag = { x, ...(x.kind === "ground" ? { ground: level.grounds?.[x.id] } : { extension: wholeExtension(this.state!.plan, x.id) }), level, grip, anchor, start: { x: e.clientX, y: e.clientY, id: e.pointerId }, base: null, moved: false, holder };
    this.extensionDrag.base = this.travelAt(this.extensionDrag, e.clientX, e.clientY);
    this.controls.enabled = false;
    holder.setPointerCapture(e.pointerId);
    if (holder !== this.renderer.domElement) {
      // A handle keeps the pointer to itself, so the picture's own listeners never hear of the drag.
      e.preventDefault();
      e.stopPropagation();
      holder.addEventListener("pointermove", this.pointerMove);
      holder.addEventListener("pointerup", this.handleUp);
      holder.addEventListener("pointercancel", this.pointerCancel);
    } else holder.style.cursor = "move";
    window.addEventListener("keydown", this.escapeDrag, true);
    this.overlay.busy(grip);
  }

  private handleUp = (e: PointerEvent) => {
    if (this.extensionDrag?.start.id === e.pointerId) this.endExtensionDrag(true);
  };

  /** Esc puts it back where it was. */
  private escapeDrag = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || !this.extensionDrag) return;
    e.preventDefault();
    e.stopPropagation();
    this.endExtensionDrag(false);
  };

  /** Where the pointer is in the extension's own directions, on the line or plane the handle runs on; null where that can't be read. */
  private travelAt(drag: Pick<ExtensionDrag, "x" | "grip" | "anchor">, clientX: number, clientY: number): Travel | null {
    const { ray } = this.rayAt(clientX, clientY);
    const frame = extensionFrame(drag.x);
    const along = new THREE.Vector3(frame.along.x, 0, -frame.along.y);
    const out = new THREE.Vector3(frame.out.x, 0, -frame.out.y);
    /** How far along a line through the anchor the pointer's ray passes nearest. */
    const onLine = (u: THREE.Vector3): number | null => {
      const w = drag.anchor.clone().sub(ray.origin);
      const b = u.dot(ray.direction);
      const spread = 1 - b * b;
      return spread < 0.01 ? null : (b * ray.direction.dot(w) - u.dot(w)) / spread;
    };
    const onPlane = (normal: THREE.Vector3): THREE.Vector3 | null => {
      if (Math.abs(ray.direction.dot(normal)) < 0.08) return null;
      const p = ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(normal, drag.anchor), new THREE.Vector3());
      return p && p.distanceTo(ray.origin) < 150 ? p.sub(drag.anchor) : null;
    };
    const none = { along: 0, out: 0, up: 0 };
    const single = (key: keyof Travel, u: THREE.Vector3): Travel | null => {
      const v = onLine(u);
      return v === null ? null : { ...none, [key]: v };
    };
    switch (drag.grip) {
      case "left":
      case "right":
        return single("along", along);
      case "front":
      case "back":
        return single("out", out);
      case "top":
        return single("up", UP);
      case "topLeft":
      case "topRight": {
        const p = onPlane(out);
        return p && { along: p.dot(along), out: 0, up: p.y };
      }
      default: {
        // Over the ground, or level with where it was grabbed; seen from nearly side on, only along the house.
        const p = onPlane(UP);
        return p ? { along: p.dot(along), out: p.dot(out), up: 0 } : drag.grip === "move" ? single("along", along) : null;
      }
    }
  }

  private pullExtension(e: PointerEvent) {
    const drag = this.extensionDrag!;
    if (!drag.moved && Math.hypot(e.clientX - drag.start.x, e.clientY - drag.start.y) <= 4) return;
    drag.moved = true;
    const now = this.travelAt(drag, e.clientX, e.clientY);
    if (!now) return;
    drag.base ??= now;
    const travel = { along: now.along - drag.base.along, out: now.out - drag.base.out, up: now.up - drag.base.up };
    const { along, out, back } = extensionFrame(drag.x);
    if (drag.ground) {
      const g = drag.ground;
      const to = { x: g.position.x + along.x * travel.along + out.x * travel.out, y: g.position.y + along.y * travel.along + out.y * travel.out };
      this.handlers.tryGround?.(g.id, drag.grip === "move" ? groundMoved(drag.level, g, to, this.state?.display.site) : groundResized(drag.level, g, drag.grip, travel, this.state?.display.site));
      return;
    }
    const x = drag.extension;
    if (!x) return;
    let changes: ExtensionChanges | null;
    if (drag.grip === "move") {
      changes = movedTo(drag.level, x, { x: back.x + along.x * travel.along + out.x * travel.out, y: back.y + along.y * travel.along + out.y * travel.out });
    } else changes = resized(drag.level, x, drag.grip, travel);
    if (changes) this.handlers.tryExtension?.(x.extension.id, changes);
  }

  private endExtensionDrag(keep: boolean) {
    const drag = this.extensionDrag;
    if (!drag) return;
    this.extensionDrag = null;
    this.controls.enabled = this.mode !== "walk";
    this.renderer.domElement.style.cursor = "";
    if (drag.holder.hasPointerCapture(drag.start.id)) drag.holder.releasePointerCapture(drag.start.id);
    if (drag.holder !== this.renderer.domElement) {
      drag.holder.removeEventListener("pointermove", this.pointerMove);
      drag.holder.removeEventListener("pointerup", this.handleUp);
      drag.holder.removeEventListener("pointercancel", this.pointerCancel);
    }
    window.removeEventListener("keydown", this.escapeDrag, true);
    this.overlay.busy(null);
    if (!drag.moved) return;
    // The garden waited while it moved: it's laid out again now, with the change kept or put back.
    this.houseKey = "";
    this.handlers.settleExtension?.(keep);
    if (!this.houseKey && this.state) this.update(this.state);
  }

  private nudgeExtension(by: number, away: number) {
    const picked = this.overlay.showing;
    const level = this.state?.plan.levels[0];
    if (!picked || !level) return;
    const g = picked.kind === "ground" ? level.grounds?.[picked.id] : undefined;
    if (g) {
      const { along, out } = extensionFrame(picked);
      const { minX, maxX, minY, maxY } = picked.rect;
      const [dx, dy] = [along.x * by + out.x * away, along.y * by + out.y * away];
      this.handlers.tryGround?.(g.id, groundOver({ minX: minX + dx, maxX: maxX + dx, minY: minY + dy, maxY: maxY + dy }, g.facing));
      this.handlers.settleExtension?.(true);
      return;
    }
    const x = extensionById(level, picked.id);
    if (!x || !by) return;
    const { min, max } = extensionReach(level, x);
    this.handlers.tryExtension?.(x.extension.id, { offset: Math.min(Math.max(x.offset + by, min), max - x.width) });
    this.handlers.settleExtension?.(true);
  }

  /** Where a new extension would stand with the pointer here, as a see-through block. */
  private previewExtension(clientX: number, clientY: number): PlacePreview | null {
    const level = this.state?.plan.levels[0];
    const hit = level ? this.solidHits(this.rayAt(clientX, clientY))[0] : undefined;
    const axes = level ? houseAxes(level) : new Map<Id, WallAxis>();
    const p = hit && { x: hit.point.x, y: -hit.point.z };
    const own = hit?.object.userData.outsideWallId as Id | undefined;
    // On a wall it goes there; over the roof against the nearest; over the ground against one within reach of it.
    const near = !p ? null : own && axes.has(own) ? { wallId: own, along: alongWall(axes.get(own)!, p) } : nearestWall(axes, p, hit!.point.y > 0.5 ? Infinity : 8);
    const axis = near ? axes.get(near.wallId) : undefined;
    if (!level || !near || !axis) {
      this.ghost.visible = false;
      return null;
    }
    const width = newExtensionWidth(axis);
    const gap = extensionSetback(axis.wall.thickness) - axis.wall.thickness / 2;
    const offset = Math.min(Math.max(nearEdge(near.along, width, axis.length / 2), gap), Math.max(gap, axis.length - gap - width));
    const spot = { wallId: near.wallId, offset };
    const problem = this.handlers.check?.({ kind: "addExtension", width, spot }) ?? null;
    this.showGhost(axis, offset, width, 0, EXTENSION_LIMITS.depth.default, 0, level.defaultWallHeight, !!problem);
    return { spot, problem, width };
  }

  /** Where on the page a handle of the picked extension is, for tests. */
  handleOnScreen(grip: Grip): { x: number; y: number } | null {
    const el = this.overlay.group.visible ? this.container.querySelector(`[data-testid="extension-handle-${grip}"]`) : null;
    const r = el?.getBoundingClientRect();
    return r && r.width ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null;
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
    this.glide = null;
    this.camera.position.set(eye.x, eye.z, -eye.y);
    this.controls.target.set(at.x, at.z, -at.y);
    this.controls.update();
  }

  partOnScreen(id: Id): { x: number; y: number } | null {
    this.camera.updateMatrixWorld();
    const rect = this.renderer.domElement.getBoundingClientRect();
    const meshes: THREE.Object3D[] = [];
    this.house.traverse((o) => o instanceof THREE.Mesh && (this.partOf(o) ?? this.groundOf(o)) === id && meshes.push(o));
    for (const mesh of meshes) {
      const p = new THREE.Box3().setFromObject(mesh).getCenter(new THREE.Vector3()).project(this.camera);
      if (Math.abs(p.x) > 1 || Math.abs(p.y) > 1 || p.z > 1) continue;
      const at = { x: rect.left + ((p.x + 1) / 2) * rect.width, y: rect.top + ((1 - p.y) / 2) * rect.height };
      const hit = this.solidHits(this.rayAt(at.x, at.y))[0];
      if (hit && (this.partOf(hit.object) ?? this.groundOf(hit.object)) === id) return at;
    }
    return null;
  }

  /** Hides the block `previewPart` shows. */
  endPreview() {
    if (!this.sketch) this.ghost.visible = false;
  }

  // ── Inside ───────────────────────────────────────────────────────────
  private rooms: RoomInterior[] = [];
  private overhead: THREE.Object3D | null = null;
  private look: InteriorLook | null = null;
  /** The room the camera is in, which its windows light; undefined while outside. */
  private room: RoomInterior | null | undefined = undefined;

  /** Adds ceilings, trims, rugs, lamps and the rest to the rooms. Not in a cutaway, where they'd float over the cut. */
  private dressRooms(model: HouseModel) {
    const state = this.state!;
    this.rooms = [];
    this.overhead = null;
    if (state.display.cutaway) return;
    this.rooms = buildInteriors(state.plan, state.upTo, state.appearance.interiorStyle);
    this.dress(model, this.rooms);
  }

  /** Draws what the rooms are fitted out with, in place of what was there. */
  private dress(model: HouseModel, rooms: readonly RoomInterior[]) {
    const ceilings = model.ceilings ?? model.slabs.map((rect) => ({ rect, z: model.wallHeight }));
    const { group, overhead } = this.dressed(rooms, ceilings);
    const was = this.overhead;
    if (was?.parent) {
      overhead.visible = was.visible;
      this.discard(was.parent);
    }
    this.house.add(group);
    this.overhead = overhead;
  }

  private dressed(rooms: readonly RoomInterior[], ceilings: Parameters<typeof buildInteriorScene>[1]) {
    const state = this.state!;
    return buildInteriorScene(rooms, ceilings, { style: state.appearance.interiorStyle, furnished: state.display.furniture, detail: this.textures.detail }, this.textures);
  }

  /** Takes something out of the scene, to be freed once the next frame has been drawn. */
  private discard(o: THREE.Object3D) {
    this.stale.push(new THREE.Group().add(o));
  }

  /** Has some furniture drawn by itself, to be moved about. Gives what goes along with it: a unit's doors, the rug under it, the lamp on it. */
  private lift(ids: ReadonlySet<Id>): THREE.Object3D | null {
    this.loosen(ids);
    if (!this.model || !this.overhead) return null;
    this.dress(this.model, dressingOf(this.rooms, ids, false));
    return this.dressed(dressingOf(this.rooms, ids, true), []).group;
  }

  /** Draws lifted furniture with the rest again, where it came from. */
  private putBack(dressing: THREE.Object3D | null) {
    this.loosen([]);
    if (!dressing || !this.model) return;
    this.discard(dressing);
    this.dress(this.model, this.rooms);
  }

  /** Which room the camera is in, if it's looking round inside. */
  private cameraRoom(): RoomInterior | null | undefined {
    if ((this.mode !== "interior" && this.mode !== "walk") || !this.rooms.length) return undefined;
    const p = this.camera.position;
    const room = roomAround(this.rooms, { x: p.x, y: -p.z }, p.y);
    // Passing through a doorway, the light stays as it was; in the garden it's the outside's again.
    if (!room && this.room) {
      const near = this.rooms.some((r) => p.x > r.bounds.minX - 0.4 && p.x < r.bounds.maxX + 0.4 && -p.z > r.bounds.minY - 0.4 && -p.z < r.bounds.maxY + 0.4);
      if (near) return this.room;
    }
    return room ?? undefined;
  }

  /** Lights the scene for where the camera is: from its room's windows inside, by the sky and sun outside. */
  private lightInside() {
    const { roof, cutaway } = this.state!.display;
    this.room = this.cameraRoom();
    const inside = this.room !== undefined;
    if (this.overhead) this.overhead.visible = inside || (roof && !cutaway && this.textures.detail);
    clearGlass(this.house, inside);
    sealWalls(this.house, inside);
    if (this.model?.outside && this.textures.detail) lightGarden(this.house, this.scene, this.model.outside, inside ? this.scene.environmentIntensity : null);
    shutDoorsOf(this.house, this.mode === "interior" ? (this.room ?? null) : null);
    this.redraw();
    this.sun.shadow.intensity = this.shade();
    if (!inside) return this.look?.leave();
    if (!this.look) {
      this.look = new InteriorLook(this.renderer);
      this.scene.add(this.look.group);
    }
    this.look.enter(this, this.room ?? null, this.state!);
  }

  private wheel = (e: WheelEvent) => {
    if (this.mode !== "interior") return;
    // Inside, the wheel zooms the lens: moving would run the camera into the wall.
    e.preventDefault();
    this.camera.fov = Math.max(25, Math.min(80, this.camera.fov + e.deltaY * 0.03));
    this.camera.updateProjectionMatrix();
  };

  private keyDown = (e: KeyboardEvent) => {
    if ((this.mode !== "walk" && !this.inside.active) || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    // With a piece of furniture picked, the arrows nudge that.
    if (this.state?.inside?.furnitureId && k.startsWith("arrow")) return;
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
    if (this.held.frames > HOLD && this.look && !this.look.settled) this.batch = Math.max(1, Math.min(4, this.batch + (dt < 0.022 ? 1 : dt > 0.045 ? -1 : 0)));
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
    } else {
      if (this.inside.active) this.inside.step(this.keys, dt);
      this.stepGlide(now);
      this.controls.update();
    }
    if (this.revealing) {
      this.revealing = false;
      this.showHandles();
    }
    this.overlay.face(this.camera);
    // Gathering a room's light takes longer by choice, and says nothing about how the outside will draw.
    const resting = this.resting();
    if (this.picture?.shading && this.held.frames < HOLD && !resting && !this.rested) {
      this.pace += (Math.min(dt * 1000, 100) - this.pace) * 0.04;
      if (this.pace > 38) this.picture.shading = false;
    }
    this.rested = resting;
    if (resting) return;
    this.draw();
    this.labelRenderer.render(this.scene, this.camera);
  };

  /** Frames still to be drawn whatever the view: a second one, for what the first set going. */
  private due = 2;
  private drawn = "";
  /** Whether the last frame was left as it was, so the time since says nothing about how long drawing takes. */
  private rested = false;

  /**
   * Has the view and its shadows drawn again. The picture is left as it is
   * while the camera's still, so call this after changing anything in the
   * scene other than through `update`. In a room, `softly` keeps what's on
   * show until the changed room's light has been gathered, for a change made
   * at once and not as something moves.
   */
  redraw(softly = false) {
    this.changes++;
    this.due = 2;
    this.sun.shadow.needsUpdate = true;
    if (softly) this.look?.unsettle();
    this.held.frames = softly ? HOLD - 1 : 0;
  }

  /** Counts the times the view has been asked to be drawn again. */
  private changes = 0;
  /** In a room: what's on show is its gathered light, not the view as it's drawn while moving. */
  private calm = false;

  /** Whether the picture on show is already right: nothing has changed since it was drawn, and nobody has moved. */
  private resting(): boolean {
    const { camera: c, ghost: g } = this;
    const view = [...c.position.toArray(), ...c.quaternion.toArray(), c.fov, ...(g.visible ? [...g.position.toArray(), ...g.scale.toArray(), g.rotation.y, (g.material as THREE.MeshBasicMaterial).color.getHex()] : [])].map((v) => v.toFixed(4)).join();
    if (view !== this.drawn) {
      this.drawn = view;
      this.due = Math.max(this.due, 1);
    }
    // In a room, light goes on being gathered once the view is still; `gather` rests by itself.
    if (this.room && this.look && !this.look.failed && this.textures.detail) return false;
    if (this.due === 0) return true;
    this.due--;
    return false;
  }

  /** Furniture drawn by itself and not with the rest of its material. */
  private loose: ReadonlySet<Id> = new Set();

  /** Lets pieces of furniture be moved about: these are drawn by themselves from now on, and any others go back with the rest. Call `redraw` as they move. */
  loosen(furnitureIds: Iterable<Id>) {
    this.loose = new Set(furnitureIds);
    batch(this.house, this.loose);
    this.redraw();
  }

  /** Houses replaced since the last frame. */
  private readonly stale: THREE.Group[] = [];
  private picture: Picture | null = null;
  /** How long frames have been taking, ms, smoothed. */
  private pace = 16;

  /** How many frames the view has stayed the same for, and what it was. */
  private held = { frames: 0, view: "" };
  /** Samples gathered per frame: as many as leave the page smooth on this machine. */
  private batch = 2;

  /** In a room, a view that's holding still gathers real light over the next second or so, then rests. True when that's the frame. */
  private gather(): boolean {
    if (!this.room || !this.look || this.look.failed || !this.textures.detail || (this.stale.length && !this.calm)) return false;
    const c = this.camera;
    const view = [...c.position.toArray(), ...c.quaternion.toArray(), c.fov].map((v) => v.toFixed(4)).join();
    if (view !== this.held.view) this.held = { frames: 0, view };
    if (this.held.frames === 0) this.look.unsettle();
    this.held.frames++;
    if (this.held.frames < HOLD) return false;
    // Once it's finished the canvas keeps the picture: nothing to draw until something changes.
    if (this.look.settled) return true;
    if (!this.look.expose(this.scene, c, this.look.gathered + this.batch)) return false;
    if (this.look.shown) this.calm = true;
    this.free();
    return true;
  }

  /** Draws a frame; on a machine that can't keep up, without the finer shading. */
  private draw() {
    if (this.cameraRoom() !== this.room) this.light();
    // Without a graphics card the extra shading would cost too many frames.
    if (this.gather()) return;
    this.calm = false;
    const inside = this.room && this.look && !this.look.failed && this.textures.detail && this.look.render(this.scene, this.camera);
    if (inside) this.renderer.setRenderTarget(null);
    else if (this.picture) this.picture.render(this.scene, this.camera);
    else this.renderer.render(this.scene, this.camera);
    this.free();
  }

  /** Frees the houses replaced since the last frame. */
  private free() {
    for (const old of this.stale.splice(0)) clearGroup(old, this.textures);
  }

  // ── Output ───────────────────────────────────────────────────────────
  /** The current view as a PNG data URL. */
  snapshot(): string {
    // Handles and measurements are for editing, not for the picture.
    const { visible } = this.overlay.group;
    this.targets.visible = false;
    this.inside.hide(true);
    const trees = visible ? this.house.children.filter((o) => o.userData.tree && !o.visible) : [];
    this.overlay.group.visible = false;
    for (const t of trees) t.visible = true;
    syncTrees(this.house);
    this.redraw();
    this.draw();
    // A room's picture is saved finished, however soon it's asked for.
    if (this.room && this.look && !this.look.failed && this.textures.detail && !this.look.settled) this.look.expose(this.scene, this.camera, undefined, false);
    for (const t of trees) t.visible = false;
    syncTrees(this.house);
    this.redraw();
    this.overlay.group.visible = visible;
    this.targets.visible = true;
    this.inside.hide(false);
    return this.renderer.domElement.toDataURL("image/png");
  }

  /** The house (without labels) as a binary glTF. */
  async exportGlb(): Promise<Blob> {
    const exporter = new GLTFExporter();
    const meshes = new THREE.Group();
    this.house.updateWorldMatrix(true, true);
    this.house.traverse((o) => {
      // Ceilings are for looking round inside; in a model they'd shut the open house.
      if (!(o instanceof THREE.Mesh) || o.userData.overhead || o.userData.batched) return;
      // Trees drawn together are still a tree each in the model: not every app that opens it knows about the other kind.
      if (o.userData.stand)
        return void (o.userData.stand as THREE.Group[]).forEach((tree) => {
          const one = new THREE.Mesh(o.geometry, o.material);
          tree.matrixWorld.decompose(one.position, one.quaternion, one.scale);
          meshes.add(one);
        });
      // Library models sit inside a placed, scaled group: export each mesh where it actually is.
      const copy = o.clone(false);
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
    el.removeEventListener("pointerleave", this.pointerLeave);
    el.removeEventListener("wheel", this.wheel);
    el.removeEventListener("keydown", this.keyDown);
    el.removeEventListener("keyup", this.keyUp);
    this.controls.dispose();
    window.removeEventListener("keydown", this.escapeDrag, true);
    this.overlay.dispose();
    this.inside.dispose();
    this.outline.dispose();
    this.targets.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    this.targetMaterial.dispose();
    this.targetEdge.dispose();
    this.ghost.geometry.dispose();
    (this.ghost.material as THREE.Material).dispose();
    for (const old of [...this.stale.splice(0), this.house]) clearGroup(old, this.textures);
    clearGroup(this.nightLights, this.textures);
    this.textures.dispose();
    this.picture?.dispose();
    this.look?.dispose();
    disposeEnvironments(this.renderer);
    this.renderer.dispose();
    el.remove();
    this.labelRenderer.domElement.remove();
  }
}
