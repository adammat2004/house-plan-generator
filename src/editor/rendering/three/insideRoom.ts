import * as THREE from "three";
import { roomConnections } from "@/domain/design/analysis";
import { describeEntity } from "@/domain/commands";
import { mountOf } from "@/domain/furniture/catalog";
import { furnitureRect } from "@/domain/furniture/geometry";
import { heights, supportOf } from "@/domain/furniture/mounts";
import { pointInPolygon } from "@/domain/geometry/polygons";
import { deriveLevelGeometry } from "@/domain/geometry/derive";
import { pointAtParam } from "@/domain/geometry/walls";
import { levelOf } from "@/domain/plan/levels";
import type { Furniture, FurnitureRotation, Id, Level, PlanDocument, Point2 } from "@/domain/plan/types";
import { poseIsClear, snapFurniture, type FurniturePose } from "../../tools/furnitureSnap";
import { roomAround, type RoomInterior } from "./interiorModel";

/**
 * Working on a room while standing in it: what's under the pointer, picking
 * a piece of furniture and dragging it over the floor, putting a new one
 * down, and stepping about or through a door into the next room. The viewer
 * owns the scene and the camera and passes its input on; the changes
 * themselves go out through the handlers, to the plan.
 */

/** What the viewer is told about the room being worked on. */
export interface InsideState {
  roomId: Id;
  /** Whether things can be changed, or only looked at. */
  editable: boolean;
  /** The piece of furniture picked. */
  furnitureId: Id | null;
  /** A new piece waiting to be put down. */
  adding: FurniturePose | null;
}

/** What a click in a room lands on. */
export type InsideThing = { kind: "furniture"; id: Id } | { kind: "room"; id: Id } | { kind: "walls" } | { kind: "floor" };

export interface InsideHandlers {
  /** A piece was picked, or with null none is any more. */
  pickFurniture(id: Id | null): void;
  /** The walls or the floor were clicked. */
  touch(part: "walls" | "floor"): void;
  /** Through a door into another room. */
  enter(roomId: Id): void;
  /** Puts a piece where it was dragged to; false when it can't go there. */
  move(id: Id, position: Point2, rotation: FurnitureRotation): boolean;
  add(pose: FurniturePose): void;
}

interface Host {
  camera: THREE.PerspectiveCamera;
  /** What the camera turns about, moved along with it. */
  target: THREE.Vector3;
  scene: THREE.Scene;
  house(): THREE.Group;
  container: HTMLElement;
  canvas: HTMLElement;
  rayAt(clientX: number, clientY: number): THREE.Raycaster;
  rooms(): readonly RoomInterior[];
  plan(): PlanDocument | null;
  /** Stops the view turning with the pointer, or lets it again. */
  hold(held: boolean): void;
  /** How much of the view's right a panel lies over, px. */
  covered(): number;
  /** Something in the scene changed without the plan changing. */
  redraw(): void;
  /** Has furniture drawn by itself, to be moved about, and gives what goes along with it, if anything. */
  lift(ids: ReadonlySet<Id>): THREE.Object3D | null;
  /** Draws it with the rest again, with what `lift` gave. */
  putBack(dressing: THREE.Object3D | null): void;
}

interface Drag {
  item: Furniture;
  level: Level;
  pointer: number;
  from: { x: number; y: number };
  /** How high up it was grabbed, and how far its middle was from there. */
  height: number;
  offset: Point2;
  /** Everything that moves with it, turning about its middle. Gathered once it really moves. */
  pivot: THREE.Group | null;
  /** What goes along with it: doors and handles, a rug, a lamp. */
  dressing: THREE.Object3D | null;
  pose: FurniturePose;
  moved: boolean;
  clear: boolean;
}

const OK = "#ffb38a";
const BAD = "#c2462f";
/** Pieces settle on a grid this fine, m, and onto walls and ends from about this near. */
const GRID = 0.1;
const REACH = 0.1;
/** Steps, m/s, and how near a wall they come, m. */
const PACE = 2;
const ELBOW = 0.2;
/** What's taller than this is walked round rather than over, m. */
const TALL = 1.3;
/** Near enough to a doorway to go through it, m. */
const DOORSTEP = 0.75;

const planOf = (v: THREE.Vector3): Point2 => ({ x: v.x, y: -v.z });

export class InsideRoom {
  private state: InsideState | null = null;
  private drag: Drag | null = null;
  private readonly outline = new THREE.Box3Helper(new THREE.Box3(), new THREE.Color(OK));
  private readonly ghost = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: OK, transparent: true, opacity: 0.55, depthWrite: false }));
  private readonly hint = document.createElement("div");
  private spot: { pose: FurniturePose; clear: boolean } | null = null;
  private hovering = 0;
  /** How the outline was last drawn. */
  private outlined = "";

  constructor(
    private readonly host: Host,
    private readonly handlers: InsideHandlers,
  ) {
    this.outline.visible = this.ghost.visible = false;
    this.ghost.userData.noOcclusion = true;
    this.ghost.renderOrder = 2;
    host.scene.add(this.outline, this.ghost);
    this.hint.className = "three-hint";
    this.hint.hidden = true;
    this.hint.setAttribute("aria-hidden", "true");
    this.hint.dataset.testid = "three-hint";
    host.container.appendChild(this.hint);
  }

  get active() {
    return this.state !== null;
  }

  /** Whether a piece is being moved, so the view mustn't turn. */
  get dragging() {
    return this.drag !== null;
  }

  /** `rebuilt`: the house's meshes are new ones. */
  update(state: InsideState | null, rebuilt: boolean) {
    const was = this.state;
    this.state = state;
    if (rebuilt || !state || (this.drag && this.drag.item.id !== state.furnitureId)) this.letGo();
    if (!state?.adding) {
      this.spot = null;
      if (this.ghost.visible) this.host.redraw();
      this.ghost.visible = false;
    }
    if (!state !== !was || was?.roomId !== state?.roomId) this.say(null);
    if (!was && !state) return;
    this.outlinePicked();
  }

  // ── What's there ─────────────────────────────────────────────────────
  private level(): Level | null {
    const plan = this.host.plan();
    return (plan && this.state && levelOf(plan, this.state.roomId)) ?? null;
  }

  private room(): RoomInterior | null {
    return this.host.rooms().find((r) => r.roomId === this.state?.roomId) ?? null;
  }

  private owner(o: THREE.Object3D, key: string): Id | null {
    const house = this.host.house();
    for (let p: THREE.Object3D | null = o; p && p !== house; p = p.parent) if (p.userData[key]) return p.userData[key] as Id;
    return null;
  }

  /** The nearest solid thing a ray meets, or a window's glass, leaving out a piece being carried. */
  private hitOf(ray: THREE.Raycaster, skip?: ReadonlySet<Id>) {
    // Trees and grass are only ever seen through a window, which the ray stops at.
    const near = this.host.house().children.filter((o) => o.visible && !o.userData.tree && !o.userData.cutout && !(o as THREE.InstancedMesh).isInstancedMesh);
    return ray.intersectObjects(near, true).find((h) => {
      if (!(h.object instanceof THREE.Mesh) || !h.object.visible) return false;
      const id = this.owner(h.object, "furnitureId");
      if (id) return !skip?.has(id);
      const material = Array.isArray(h.object.material) ? h.object.material[0] : h.object.material;
      return !material?.transparent || !!h.object.userData.openingId;
    });
  }

  /** What a click here would land on. */
  thingAt(ray: THREE.Raycaster): { thing: InsideThing; point: THREE.Vector3 } | null {
    const [room, level] = [this.room(), this.level()];
    const hit = room && level ? this.hitOf(ray) : undefined;
    if (!hit || !room || !level || hit.point.y > room.ceilingZ + 0.05) return null;
    const at = (thing: InsideThing) => ({ thing, point: hit.point });
    const furnitureId = this.owner(hit.object, "furnitureId");
    // A piece in the next room, seen through a doorway, is a way into that room.
    const near = hit.point.clone().addScaledVector(ray.ray.direction, -0.06);
    const around = roomAround(this.host.rooms(), planOf(near), near.y);
    if (around && around.roomId !== room.roomId) return at({ kind: "room", id: around.roomId });
    if (furnitureId) return at({ kind: "furniture", id: furnitureId });
    const openingId = this.owner(hit.object, "openingId");
    if (openingId) {
      const to = roomConnections(level, room.roomId).find((c) => c.openingId === openingId)?.target;
      if (to?.kind === "room") return at({ kind: "room", id: to.roomId });
      // A window or a door to the outside; the wall over and under it is still wall.
      const plain = hit.object.userData.shell && !hit.object.userData.leaf;
      return plain && around ? at({ kind: "walls" }) : null;
    }
    if (!around) return null;
    return at(hit.object.userData.roomId ? { kind: "floor" } : { kind: "walls" });
  }

  private nameOf(thing: InsideThing): string | null {
    const plan = this.host.plan();
    const level = this.level();
    if (!plan || !level || !this.state) return null;
    const { editable, furnitureId } = this.state;
    if (thing.kind === "room") {
      const name = levelOf(plan, thing.id)?.rooms[thing.id]?.name;
      return name ? `Go to ${name}` : null;
    }
    if (!editable) return null;
    if (thing.kind === "walls") return "Paint the walls";
    if (thing.kind === "floor") return "Change the floor";
    return thing.id === furnitureId ? "Drag to move" : describeEntity(level, thing.id);
  }

  /** A point on the page where a click would land on this, or on any of its kind with the id "*", for tests; null if it isn't in view. */
  onScreen(wanted: InsideThing): { x: number; y: number } | null {
    const box = this.host.canvas.getBoundingClientRect();
    const id = (t: InsideThing) => ("id" in t ? t.id : "");
    // From the middle out, clear of the panels at the sides and bottom.
    const steps = [0.5, 0.46, 0.54, 0.42, 0.58, 0.38, 0.62, 0.34, 0.66, 0.3, 0.26, 0.22, 0.18, 0.14, 0.1];
    for (const v of [0.5, 0.6, 0.4, 0.7, 0.3]) {
      for (const u of steps) {
        const at = { x: box.left + box.width * u, y: box.top + box.height * v };
        const thing = this.thingAt(this.host.rayAt(at.x, at.y))?.thing;
        if (thing && thing.kind === wanted.kind && (id(wanted) === "*" || id(thing) === id(wanted))) return at;
      }
    }
    return null;
  }

  // ── Words by the pointer ─────────────────────────────────────────────
  say(text: string | null, e?: { clientX: number; clientY: number }) {
    this.hint.hidden = !text;
    if (!text || !e) return;
    const box = this.host.container.getBoundingClientRect();
    if (this.hint.textContent !== text) this.hint.textContent = text;
    // On the pointer's left where there's no room on its right.
    const left = e.clientX - box.left + 16;
    const over = left + this.hint.offsetWidth > box.width - Math.max(this.host.covered(), 8);
    this.hint.style.transform = `translate(${Math.round(over ? left - this.hint.offsetWidth - 32 : left)}px, ${Math.round(e.clientY - box.top + 18)}px)`;
  }

  // ── Pointer ──────────────────────────────────────────────────────────
  /** True when it takes the pointer, so the view stays still. */
  down(e: PointerEvent): boolean {
    const state = this.state;
    if (!state?.editable || state.adding || !state.furnitureId || e.button !== 0) return false;
    const found = this.thingAt(this.host.rayAt(e.clientX, e.clientY));
    const level = this.level();
    const item = level?.furniture[state.furnitureId];
    if (!level || !item || found?.thing.kind !== "furniture" || found.thing.id !== item.id) return false;
    const at = planOf(found.point);
    this.drag = { item, level, pointer: e.pointerId, from: { x: e.clientX, y: e.clientY }, height: found.point.y, offset: { x: item.position.x - at.x, y: item.position.y - at.y }, pivot: null, dressing: null, pose: item, moved: false, clear: true };
    this.host.hold(true);
    this.host.canvas.setPointerCapture(e.pointerId);
    return true;
  }

  move(e: PointerEvent) {
    if (!this.state) return;
    const drag = this.drag;
    if (drag) {
      if (drag.pointer !== e.pointerId || (!drag.moved && Math.hypot(e.clientX - drag.from.x, e.clientY - drag.from.y) <= 4)) return;
      drag.moved = true;
      this.carry(drag, e);
      return;
    }
    // Once a frame is plenty for what's only being pointed at.
    if (e.buttons !== 0 || e.pointerType === "touch") return this.say(null);
    const at = { clientX: e.clientX, clientY: e.clientY };
    cancelAnimationFrame(this.hovering);
    this.hovering = requestAnimationFrame(() => this.hover(at));
  }

  private hover(e: { clientX: number; clientY: number }) {
    if (!this.state) return;
    if (this.state.adding) {
      this.aimNew(e);
      this.host.canvas.style.cursor = "copy";
      return this.say(this.spot?.clear ? "Click to put it here" : this.spot ? "Something's in the way here" : null, e);
    }
    const found = this.thingAt(this.host.rayAt(e.clientX, e.clientY));
    const text = found && this.nameOf(found.thing);
    this.host.canvas.style.cursor = !text ? "" : found.thing.kind === "furniture" && found.thing.id === this.state.furnitureId ? "grab" : "pointer";
    this.say(text, e);
  }

  /** The pointer came up where it went down, or a drag of a piece ended. True when that was a drag. */
  up(e: PointerEvent): boolean {
    const drag = this.drag;
    if (!drag || drag.pointer !== e.pointerId) return false;
    this.host.hold(false);
    this.host.canvas.style.cursor = "grab";
    this.say(null);
    if (!drag.moved) {
      this.drag = null;
      return true;
    }
    const { position, rotation } = drag.pose;
    const same = position.x === drag.item.position.x && position.y === drag.item.position.y && rotation === drag.item.rotation;
    // The plan changing draws the house again, with the piece where it was put.
    if (same || !this.handlers.move(drag.item.id, position, rotation)) this.letGo();
    else this.host.putBack(null);
    this.drag = null;
    return true;
  }

  /** A drag given up, or the piece it was on gone: everything back where it was. */
  letGo() {
    const drag = this.drag;
    if (!drag) return;
    this.drag = null;
    if (drag.pivot) {
      this.place(drag.pivot, drag.item);
      // Back among the rest, unless the house has been built again since.
      const house = this.host.house();
      if (drag.pivot.parent === house) {
        for (const o of [...drag.pivot.children]) if (o !== drag.dressing) house.attach(o);
        house.remove(drag.pivot);
        this.host.putBack(drag.dressing);
      } else this.host.putBack(null);
    }
    this.host.hold(false);
    this.say(null);
    this.outlinePicked();
  }

  leave() {
    cancelAnimationFrame(this.hovering);
    this.say(null);
    if (this.ghost.visible) this.host.redraw();
    this.ghost.visible = false;
    this.spot = null;
  }

  click(e: { clientX: number; clientY: number }) {
    const state = this.state;
    if (!state) return;
    if (state.adding) {
      this.aimNew(e);
      if (this.spot) this.handlers.add(this.spot.pose);
      return;
    }
    const found = this.thingAt(this.host.rayAt(e.clientX, e.clientY));
    if (!found) return this.handlers.pickFurniture(null);
    const { thing } = found;
    if (thing.kind === "room") return this.handlers.enter(thing.id);
    if (!state.editable) return;
    if (thing.kind === "furniture") this.handlers.pickFurniture(thing.id);
    else {
      // With a piece picked, a click beside it only lets go of it.
      const held = state.furnitureId !== null;
      this.handlers.pickFurniture(null);
      if (!held) this.handlers.touch(thing.kind);
    }
  }

  // ── Moving a piece ───────────────────────────────────────────────────
  private place(pivot: THREE.Object3D, { position, rotation }: Pick<Furniture, "position" | "rotation">) {
    pivot.position.set(position.x, 0, -position.y);
    pivot.rotation.y = (rotation * Math.PI) / 180;
    pivot.updateMatrixWorld(true);
    this.host.redraw();
  }

  /** Puts a piece's meshes, and those of what stands on it, under one pivot at its middle. */
  private gather(drag: Drag): THREE.Group {
    const { item, level } = drag;
    const house = this.host.house();
    const ids = new Set([item.id]);
    const all = Object.values(level.furniture);
    if (mountOf(item.kind) === "floor") for (const f of all) if (mountOf(f.kind) === "top" && supportOf(all, f)?.id === item.id) ids.add(f.id);
    drag.dressing = this.host.lift(ids);
    const pivot = new THREE.Group();
    house.add(pivot);
    this.place(pivot, item);
    for (const child of [...house.children]) if (ids.has(child.userData.furnitureId as Id)) pivot.attach(child);
    if (drag.dressing) pivot.attach(drag.dressing);
    return pivot;
  }

  private carry(drag: Drag, e: PointerEvent) {
    const ray = this.host.rayAt(e.clientX, e.clientY);
    const at = mountOf(drag.item.kind) === "wall" ? this.hitOf(ray, new Set([drag.item.id]))?.point : this.onPlane(ray, drag.height);
    if (!at) return;
    const p = planOf(at);
    const grabbed = mountOf(drag.item.kind) === "wall" ? { x: 0, y: 0 } : drag.offset;
    const pose = this.settle(drag.level, { ...drag.item, position: { x: p.x + grabbed.x, y: p.y + grabbed.y } });
    if (!pose) return;
    drag.pivot ??= this.gather(drag);
    drag.pose = pose;
    drag.clear = poseIsClear(drag.level, pose, drag.item.id);
    this.place(drag.pivot, pose);
    this.outlinePicked();
    this.host.canvas.style.cursor = "grabbing";
    this.say(drag.clear ? null : "Something's in the way here", e);
  }

  /** Where the ray meets a level plane, if it does within reach. */
  private onPlane(ray: THREE.Raycaster, height: number): THREE.Vector3 | null {
    const at = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -height), new THREE.Vector3());
    return at && at.distanceTo(ray.ray.origin) < 40 ? at : null;
  }

  /** Where a piece held here would come to rest, kept inside this room; null where it can't be. */
  private settle(level: Level, pose: FurniturePose): FurniturePose | null {
    const room = this.room();
    if (!room) return null;
    const r = furnitureRect(pose);
    const [hw, hd] = [(r.maxX - r.minX) / 2, (r.maxY - r.minY) / 2];
    const within = (v: number, lo: number, hi: number) => (lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, v)));
    const { bounds: b } = room;
    const position = { x: within(pose.position.x, b.minX + hw, b.maxX - hw), y: within(pose.position.y, b.minY + hd, b.maxY - hd) };
    const inRoom = (p: Point2) => room.clear.some((poly) => pointInPolygon(poly, p));
    if (!inRoom(position)) return null;
    const settled = snapFurniture(level, { ...pose, position }, { radius: REACH, grid: GRID }).pose;
    return inRoom(settled.position) ? settled : null;
  }

  // ── A new piece ──────────────────────────────────────────────────────
  private aimNew(e: { clientX: number; clientY: number }) {
    const [level, room, adding] = [this.level(), this.room(), this.state?.adding];
    this.spot = null;
    const hit = level && room && adding ? this.hitOf(this.host.rayAt(e.clientX, e.clientY)) : undefined;
    const pose = hit && this.settle(level!, { ...adding!, position: planOf(hit.point) });
    this.ghost.visible = !!pose;
    this.host.redraw();
    if (!pose) return;
    const clear = poseIsClear(level!, pose);
    this.spot = { pose, clear };
    const height = pose.height ?? 0.5;
    const mount = mountOf(pose.kind);
    const all = Object.values(level!.furniture);
    const under = mount === "top" ? supportOf(all, pose) : null;
    const foot = room!.floorZ + 0.04 + (mount === "ceiling" ? room!.ceilingZ - room!.floorZ - 0.04 - height : mount === "wall" ? heights({ ...pose, height })[0] : under ? heights(under)[1] : 0);
    this.ghost.scale.set(pose.width, Math.max(height, 0.02), pose.depth);
    this.ghost.position.set(pose.position.x, foot + height / 2, -pose.position.y);
    this.ghost.rotation.y = (pose.rotation * Math.PI) / 180;
    (this.ghost.material as THREE.MeshBasicMaterial).color.set(clear ? OK : BAD);
  }

  private outlinePicked() {
    const id = this.state?.furnitureId;
    const box = this.outline.box.makeEmpty();
    if (id) for (const o of this.drag?.pivot?.children ?? this.host.house().children) if (o.userData.furnitureId === id) box.expandByObject(o);
    const shown = !box.isEmpty();
    if (shown) box.expandByScalar(0.02);
    (this.outline.material as THREE.LineBasicMaterial).color.set(this.drag && !this.drag.clear ? BAD : OK);
    this.outline.visible = shown;
    const looks = shown ? [...box.min.toArray(), ...box.max.toArray(), this.drag?.clear].join() : "";
    if (looks === this.outlined) return;
    this.outlined = looks;
    this.host.redraw();
  }

  /** The picture without what's only there for editing. */
  hide(hidden: boolean) {
    this.outline.visible = !hidden && !this.outline.box.isEmpty();
    if (hidden) this.ghost.visible = false;
  }

  // ── Stepping about ───────────────────────────────────────────────────
  /** Somewhere to stand: on this room's floor, off the walls and clear of anything tall. */
  private standable(room: RoomInterior, level: Level, p: Point2): boolean {
    const inRoom = (q: Point2) => room.clear.some((poly) => pointInPolygon(poly, q));
    if (![[0, 0], [ELBOW, 0], [-ELBOW, 0], [0, ELBOW], [0, -ELBOW]].every(([x, y]) => inRoom({ x: p.x + x, y: p.y + y }))) return false;
    return !Object.values(level.furniture).some((f) => {
      if (mountOf(f.kind) !== "floor" || f.height < TALL) return false;
      const r = furnitureRect(f);
      return p.x > r.minX - 0.1 && p.x < r.maxX + 0.1 && p.y > r.minY - 0.1 && p.y < r.maxY + 0.1;
    });
  }

  /** Steps with the keys held, sliding along walls and going through a door it comes up against. */
  step(keys: ReadonlySet<string>, dt: number) {
    const ahead = (keys.has("w") || keys.has("arrowup") ? 1 : 0) - (keys.has("s") || keys.has("arrowdown") ? 1 : 0);
    const aside = (keys.has("d") || keys.has("arrowright") ? 1 : 0) - (keys.has("a") || keys.has("arrowleft") ? 1 : 0);
    const [room, level] = [this.room(), this.level()];
    if ((!ahead && !aside) || !room || !level || this.drag) return;
    const look = this.host.target.clone().sub(this.host.camera.position).setY(0).normalize();
    const way = { x: look.x * ahead - look.z * aside, y: -look.z * ahead - look.x * aside };
    const long = Math.hypot(way.x, way.y) || 1;
    const by = { x: (way.x / long) * PACE * dt, y: (way.y / long) * PACE * dt };
    const from = planOf(this.host.camera.position);
    // Put down somewhere tight, such as by a wardrobe, any step is allowed that stays in the room.
    const stuck = !this.standable(room, level, from);
    const free = (p: Point2) => this.standable(room, level, p) || (stuck && room.clear.some((poly) => pointInPolygon(poly, p)));
    const tries = [by, { x: by.x, y: 0 }, { x: 0, y: by.y }].filter((d) => Math.hypot(d.x, d.y) > 1e-6);
    if (!free({ x: from.x + by.x, y: from.y + by.y })) {
      const next = this.doorAhead(level, room.roomId, from, { x: way.x / long, y: way.y / long });
      if (next) return this.handlers.enter(next);
    }
    const ok = tries.find((d) => free({ x: from.x + d.x, y: from.y + d.y }));
    if (!ok) return;
    const shift = new THREE.Vector3(ok.x, 0, -ok.y);
    this.host.camera.position.add(shift);
    this.host.target.add(shift);
  }

  private doorAhead(level: Level, roomId: Id, from: Point2, way: Point2): Id | null {
    const { axes } = deriveLevelGeometry(level);
    for (const c of roomConnections(level, roomId)) {
      if (c.kind !== "door" || c.target.kind !== "room") continue;
      const o = level.openings[c.openingId];
      const axis = axes.get(o.wallId);
      if (!axis) continue;
      const mid = pointAtParam(axis, o.offset + o.width / 2);
      const to = { x: mid.x - from.x, y: mid.y - from.y };
      // Wide openings are gone through anywhere along them.
      const along = Math.abs(to.x * axis.dir.x + to.y * axis.dir.y);
      const across = Math.abs(to.x * axis.normal.x + to.y * axis.normal.y);
      const towards = (to.x * axis.normal.x + to.y * axis.normal.y > 0 ? 1 : -1) * (way.x * axis.normal.x + way.y * axis.normal.y);
      if (along < o.width / 2 + 0.1 && across < DOORSTEP && towards > 0.5) return c.target.roomId;
    }
    return null;
  }

  dispose() {
    cancelAnimationFrame(this.hovering);
    this.outline.dispose();
    this.ghost.geometry.dispose();
    (this.ghost.material as THREE.Material).dispose();
    this.hint.remove();
  }
}
