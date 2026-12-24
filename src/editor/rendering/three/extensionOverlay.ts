import * as THREE from "three";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { CSS2DObject } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import { lengthText } from "@/components/units";
import { COLOR } from "@/design/tokens";
import { extensionFrame, extensionPoint, GRIPS, type Grip, type Handled } from "./extensionDrag";

/**
 * What stands round the extension, patio, driveway or garage picked in
 * Exterior: its edges in blue,
 * handles to pull, its width, depth and height measured beside it, and a
 * small bar to move, copy or remove it. The handles and bar are page
 * elements laid over the picture, so they keep their size however far away
 * the house is.
 */

export interface OverlayHandlers {
  /** The pointer went down on a handle, or on the bar's move button. */
  grab(grip: Grip | "move", e: PointerEvent, from: HTMLElement): void;
  /** Arrow keys on the move button, in metres: along its front to the right, and out from the house. */
  nudge(along: number, out: number): void;
  copy(what: Handled): void;
  remove(what: Handled): void;
}

/** Where each handle sits on the extension's box: along its front, out from the house, and up its height, each 0 to 1. */
export const GRIP_AT: Record<Grip, [number, number, number]> = {
  topLeft: [0, 1, 1],
  topRight: [1, 1, 1],
  bottomLeft: [0, 1, 0],
  bottomRight: [1, 1, 0],
  left: [0, 0.5, 0.5],
  right: [1, 0.5, 0.5],
  front: [0.5, 1, 0.5],
  top: [0.5, 1, 1],
  back: [0.5, 0, 0.5],
};
/** Which handles what stands in the garden has: its height is fixed, and its back is free to pull. */
const ON_GROUND: ReadonlySet<Grip> = new Set(["bottomLeft", "bottomRight", "left", "right", "front", "back"]);
/** The measurements stand this far off the walls. */
const OFF = 0.6;
const TICK = 0.16;
const PROUD = 0.03;

const icon = (d: string) => `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const MOVE = "M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3";
const COPY = "M9 9h11v11H9zM5 15H4V4h11v1";
const TRASH = "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5";

type P3 = { x: number; y: number; z: number };

export class ExtensionOverlay {
  readonly group = new THREE.Group();
  private readonly edges = new LineMaterial({ color: COLOR.handle, linewidth: 3 });
  private readonly hidden = new LineMaterial({ color: COLOR.handle, linewidth: 1.5, transparent: true, opacity: 0.4, depthTest: false });
  private readonly rule = new LineMaterial({ color: COLOR.handle, linewidth: 1.5, dashed: true, dashSize: 0.14, gapSize: 0.09, depthTest: false, transparent: true });
  private readonly tips = new LineMaterial({ color: COLOR.handle, linewidth: 2, depthTest: false, transparent: true });
  private lines: Array<{ mesh: LineSegments2; key: string }> = [];
  private readonly handles = new Map<Grip, CSS2DObject>();
  private readonly labels: Record<"width" | "depth" | "height", CSS2DObject>;
  private readonly bar: CSS2DObject;
  private readonly why: HTMLElement;
  private readonly row: HTMLElement;
  private readonly buttons: Record<"move" | "copy" | "remove", HTMLButtonElement>;
  private shown: { x: Handled; top: number } | null = null;
  /** Which end of the front the depth is measured at: the one nearer the camera. */
  private right = true;

  constructor(handlers: OverlayHandlers) {
    for (const grip of GRIPS) {
      const el = document.createElement("span");
      el.className = `extension-handle is-${grip}${grip.length > 6 ? "" : " is-small"}`;
      el.dataset.testid = `extension-handle-${grip}`;
      // The panel's sliders do the same from the keyboard and to a screen reader.
      el.setAttribute("aria-hidden", "true");
      el.addEventListener("pointerdown", (e) => handlers.grab(grip, e, el));
      // A pull isn't a text selection.
      el.addEventListener("mousedown", (e) => e.preventDefault());
      const object = new CSS2DObject(el);
      this.handles.set(grip, object);
      this.group.add(object);
    }
    const label = (name: string) => {
      const el = document.createElement("span");
      el.className = "extension-size";
      el.dataset.testid = `extension-size-${name}`;
      const object = new CSS2DObject(el);
      this.group.add(object);
      return object;
    };
    this.labels = { width: label("width"), depth: label("depth"), height: label("height") };

    const wrap = document.createElement("div");
    wrap.className = "extension-bar";
    const row = document.createElement("div");
    row.className = "extension-bar-row";
    row.setAttribute("role", "toolbar");
    this.row = row;
    const button = (name: string, d: string) => {
      const b = document.createElement("button");
      b.type = "button";
      b.dataset.testid = `extension-${name}`;
      b.innerHTML = icon(d);
      row.appendChild(b);
      return b;
    };
    const move = button("move", MOVE);
    move.classList.add("is-move");
    move.addEventListener("pointerdown", (e) => handlers.grab("move", e, move));
    move.addEventListener("dragstart", (e) => e.preventDefault());
    move.addEventListener("keydown", (e) => {
      const by = ({ ArrowLeft: [-0.05, 0], ArrowRight: [0.05, 0], ArrowUp: [0, -0.05], ArrowDown: [0, 0.05] } as Record<string, [number, number]>)[e.key];
      if (!by) return;
      e.preventDefault();
      e.stopPropagation();
      const k = e.shiftKey ? 5 : 1;
      handlers.nudge(by[0] * k, by[1] * k);
    });
    const copy = button("copy", COPY);
    copy.addEventListener("click", () => this.shown && handlers.copy(this.shown.x));
    const remove = button("remove", TRASH);
    remove.addEventListener("click", () => this.shown && handlers.remove(this.shown.x));
    this.buttons = { move, copy, remove };
    this.why = document.createElement("p");
    this.why.className = "extension-why";
    this.why.setAttribute("role", "status");
    wrap.append(row, this.why);
    this.bar = new CSS2DObject(wrap);
    this.bar.center.set(0.5, 1);
    this.group.add(this.bar);
    this.group.visible = false;
  }

  /** Stands it round something, or puts it away with null. `top` is the highest point of its roof. */
  show(x: Handled | null, top = 0) {
    this.shown = x ? { x, top } : null;
    this.group.visible = !!x;
    this.bar.element.classList.toggle("is-above", x?.kind === "ground");
    if (!x) return;
    const words = { move: `Move the ${x.noun}: drag, or use the arrow keys`, copy: `Copy the ${x.noun}`, remove: `Remove the ${x.noun}` };
    this.row.setAttribute("aria-label", x.noun[0].toUpperCase() + x.noun.slice(1));
    for (const [name, text] of Object.entries(words) as Array<[keyof typeof words, string]>) {
      this.buttons[name].setAttribute("aria-label", text);
      this.buttons[name].title = text;
    }
    for (const [grip, object] of this.handles) object.visible = x.kind === "ground" ? ON_GROUND.has(grip) : grip !== "back";
    this.labels.height.visible = x.kind === "extension";
    this.draw();
  }

  get showing(): Handled | null {
    return this.shown?.x ?? null;
  }

  /** What's wrong with where a drag has got to, in words; the edges turn red with it. */
  problem(why: string | null) {
    const colour = why ? COLOR.danger : COLOR.handle;
    for (const m of [this.edges, this.hidden, this.rule, this.tips]) m.color.set(colour);
    this.why.textContent = why ?? "";
    this.why.hidden = !why;
  }

  /** While something is pulled, the bar and the other handles step back. */
  busy(grip: Grip | "move" | null) {
    this.bar.element.classList.toggle("is-busy", grip !== null);
    for (const [g, object] of this.handles) object.element.classList.toggle("is-held", g === grip);
  }

  /** Keeps the measurements on the side the camera is on. */
  face(camera: THREE.Camera) {
    if (!this.shown) return;
    if (this.shown.x.kind === "ground") this.liftBar(camera);
    const { along, back } = extensionFrame(this.shown.x);
    const right = (camera.position.x - back.x) * along.x + (-camera.position.z - back.y) * along.y >= 0;
    if (right === this.right) return;
    this.right = right;
    this.draw();
  }

  /** Over something in the garden the bar stands above its handles as they show from here, so it never lies on one: seen from high up they spread out all round it. */
  private liftBar(camera: THREE.Camera) {
    const { x, top } = this.shown!;
    const middle = extensionPoint(x, 0.5, 0.5);
    const spots = [new THREE.Vector3(middle.x, Math.max(top, x.height), -middle.y), ...[...this.handles.values()].filter((o) => o.visible).map((o) => o.position)];
    const height = (p: THREE.Vector3) => p.clone().project(camera).y;
    this.bar.position.copy(spots.reduce((a, b) => (height(b) > height(a) ? b : a)));
  }

  private set(key: string, material: LineMaterial, points: P3[], order: number) {
    let line = this.lines.find((l) => l.key === key);
    if (!line) {
      line = { key, mesh: new LineSegments2(new LineSegmentsGeometry(), material) };
      line.mesh.renderOrder = order;
      line.mesh.frustumCulled = false;
      this.lines.push(line);
      this.group.add(line.mesh);
    }
    // The number of lines never changes, but a geometry's buffers can't be resized in place, so each is made afresh.
    line.mesh.geometry.dispose();
    line.mesh.geometry = new LineSegmentsGeometry();
    line.mesh.geometry.setPositions(points.flatMap((p) => [p.x, p.z, -p.y]));
    line.mesh.computeLineDistances();
  }

  private draw() {
    const { x, top } = this.shown!;
    const { along, out } = extensionFrame(x);
    const at = (s: number, d: number, z: number, side = 0, forward = 0): P3 => {
      const p = extensionPoint(x, s, d);
      return { x: p.x + along.x * side + out.x * forward, y: p.y + along.y * side + out.y * forward, z };
    };
    const put = (object: CSS2DObject, p: P3) => object.position.set(p.x, p.z, -p.y);

    // The box, a hair proud of the walls so its edges aren't lost in them.
    const corner = (s: number, d: number, z: number) => at(s, d, z, s ? PROUD : -PROUD, d ? PROUD : 0);
    const h = x.height;
    const ring = [[0, 0], [0, 1], [1, 1], [1, 0]] as const;
    const box = [0.02, h].flatMap((z) => ring.slice(0, 3).flatMap((c, i) => [corner(c[0], c[1], z), corner(ring[i + 1][0], ring[i + 1][1], z)]));
    for (const c of ring) box.push(corner(c[0], c[1], 0.02), corner(c[0], c[1], h));
    this.set("edges", this.edges, box, 5);
    this.set("hidden", this.hidden, box, 4);
    for (const [grip, object] of this.handles) {
      const [s, d, z] = GRIP_AT[grip];
      put(object, corner(s, d, z * h));
    }

    // Measurements: the width along the front, the depth and height at the end nearer the camera.
    const near = this.right ? 1 : 0;
    const away = this.right ? OFF : -OFF;
    const g = 0.05;
    const rules: Array<[P3, P3]> = [
      [at(0, 1, g, 0, OFF), at(1, 1, g, 0, OFF)],
      [at(near, 0, g, away), at(near, 1, g, away)],
      [at(near, 1, g, away * 0.7, OFF * 0.7), at(near, 1, h, away * 0.7, OFF * 0.7)],
    ];
    if (x.kind === "ground") rules.pop();
    this.set("rules", this.rule, rules.flat(), 6);
    // An arrowhead at each end, spread flat on the ground or against the sky.
    const spread = [out, along, along].map((v) => ({ x: v.x * TICK * 0.5, y: v.y * TICK * 0.5 }));
    const heads = rules.flatMap(([a, b], i) => {
      const length = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) || 1;
      const u = { x: ((b.x - a.x) / length) * TICK, y: ((b.y - a.y) / length) * TICK, z: ((b.z - a.z) / length) * TICK };
      const w = spread[i];
      return [1, -1].flatMap((side) => [
        a,
        { x: a.x + u.x + w.x * side, y: a.y + u.y + w.y * side, z: a.z + u.z },
        b,
        { x: b.x - u.x + w.x * side, y: b.y - u.y + w.y * side, z: b.z - u.z },
      ]);
    });
    this.set("tips", this.tips, heads, 6);
    const middles = rules.map(([a, b]) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 }));
    (["width", "depth", "height"] as const).forEach((name, i) => {
      if (!middles[i]) return;
      put(this.labels[name], middles[i]);
      const text = lengthText(x[name], 2);
      if (this.labels[name].element.textContent !== text) this.labels[name].element.textContent = text;
    });
    put(this.bar, at(0.5, 0.5, Math.max(top, h) + 0.5));
  }

  dispose() {
    for (const { mesh } of this.lines) mesh.geometry.dispose();
    for (const m of [this.edges, this.hidden, this.rule, this.tips]) m.dispose();
    this.group.traverse((o) => o instanceof CSS2DObject && o.element.remove());
  }
}
