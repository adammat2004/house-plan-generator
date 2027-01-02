import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { RectAreaLightUniformsLib } from "three/examples/jsm/lights/RectAreaLightUniformsLib.js";
import { Exposure, FULL, SHOWN_FROM, type ExposureLight } from "./exposure";
import type { RoomInterior } from "./interiorModel";
import { Meter } from "./meter";
import { Mirrors } from "./mirrors";
import { RoomReflections } from "./roomReflections";
import { brightness, emittersOf, type Vec } from "./roomLight";
import { ROOM_LAMP, type Lighting, type LightTarget, type Sky } from "./sceneBuilder";

/**
 * How the house is lit and drawn from inside a room: daylight pours in from
 * that room's windows, the even light from all round is turned down, the sun
 * comes in only where a window lets it, and corners and the undersides of
 * things darken (ambient occlusion). It works on top of `applyLighting`,
 * which sets the sky and sun for the whole scene and stays in charge outside.
 */

/** Always this many window lights in the scene, dark when spare: a changing number would recompile every material. */
const WINDOW_LIGHTS = 3;

const DAY: Record<Lighting, { window: string; power: number; fill: number; bounce: string; env: number; lamp: number; exposure: number }> = {
  morning: { window: "#fff0dc", power: 6.5, fill: 1.5, bounce: "#d9cbb8", env: 0.35, lamp: 1.4, exposure: 1.2 },
  midday: { window: "#fffaf0", power: 7, fill: 1.4, bounce: "#dbd2c4", env: 0.35, lamp: 1, exposure: 1.12 },
  evening: { window: "#ffd9b5", power: 4.5, fill: 1, bounce: "#cdb7a0", env: 0.39, lamp: 3.4, exposure: 1.2 },
  night: { window: "#8ea6d6", power: 0.25, fill: 0.3, bounce: "#b09a80", env: 0.3, lamp: 5, exposure: 1.1 },
};

/** In a long exposure light really bounces, so little of the even light standing in for that is left. */
const EXPOSED = { fill: 0.08, env: 0.16, exposure: 1.3, usual: 0.45, lampsByDay: 0.3 };

/** The same, while the view moves: the room's own light in place of the sky's. */
const LIVE_FILL = 0.35;

/**
 * The view while it moves is drawn as brightly as the long exposure it settles
 * into: each finished one says by how much they differ. Until there's one of
 * the room, what rooms mostly differ by in that light.
 */
const USUAL_MATCH: Record<Lighting, number> = { morning: 0.62, midday: 0.62, evening: 0.6, night: 0.57 };

let areaLightsReady = false;

export class InteriorLook {
  private readonly windows: THREE.RectAreaLight[] = [];
  private readonly lamp = new THREE.PointLight("#ffe9cd", 0, 9, 1.4);
  private composer: { composer: EffectComposer; render: RenderPass; ao: GTAOPass; size: THREE.Vector2 } | null = null;
  private readonly exposure: Exposure;
  private readonly mirrors: Mirrors;
  private readonly reflections: RoomReflections;
  private room: RoomInterior | null = null;
  private target: LightTarget | null = null;
  private light: ExposureLight | null = null;
  /** What the long exposure's brightness is turned up or down by, for the room. */
  private metered = 1;
  private readonly meter: Meter;
  /** How much brighter than they come out the rooms seen so far are drawn while the view moves. */
  private readonly matches = new Map<string, number>();
  private matched = { key: "", usual: 1 };
  readonly group = new THREE.Group();

  constructor(private readonly renderer: THREE.WebGLRenderer) {
    if (!areaLightsReady) {
      RectAreaLightUniformsLib.init();
      areaLightsReady = true;
    }
    for (let i = 0; i < WINDOW_LIGHTS; i++) {
      const light = new THREE.RectAreaLight("#ffffff", 0, 1, 1);
      this.windows.push(light);
      this.group.add(light);
    }
    this.exposure = new Exposure(renderer);
    this.meter = new Meter(renderer);
    this.mirrors = new Mirrors(renderer);
    this.reflections = new RoomReflections(renderer);
    this.group.add(this.lamp, this.exposure.group);
    this.group.visible = false;
  }

  /** Turns the scene's own lights down for being indoors and lights `room`. Call after `applyLighting`. */
  enter(target: LightTarget, room: RoomInterior | null, state: { lighting: Lighting; sky: Sky }) {
    const day = DAY[state.lighting];
    const overcast = state.sky === "overcast";
    // Light bouncing round a room comes off its walls and floor, not the sky and lawn outside.
    target.hemi.color.set("#fdfbf6");
    target.hemi.groundColor.set(day.bounce);
    target.hemi.intensity = day.fill * (overcast ? 0.9 : 1);
    target.scene.environmentIntensity *= day.env;
    // At dusk they're turned up to show from the garden; in the room itself that would be too bright.
    for (const o of target.nightLights.children) if (o instanceof THREE.PointLight) o.intensity = Math.min(o.intensity, ROOM_LAMP);
    // Outdoors a little sun leaks into the shade to keep it legible; indoors that would light every wall.
    target.sun.shadow.intensity = 1;
    target.renderer.toneMappingExposure = day.exposure;
    this.group.visible = true;
    // The biggest windows light the room; a room with none has its lamp turned up.
    const lit = [...(room?.windows ?? [])].sort((a, b) => b.width * (b.z1 - b.z0) - a.width * (a.z1 - a.z0)).slice(0, WINDOW_LIGHTS);
    this.windows.forEach((light, i) => {
      const w = lit[i];
      light.intensity = w ? day.power * (overcast ? 0.75 : 1) : 0;
      if (!w) return;
      light.color.set(day.window);
      light.width = w.width;
      light.height = w.z1 - w.z0;
      light.position.set(w.at.x + w.into.x * 0.03, (w.z0 + w.z1) / 2, -(w.at.y + w.into.y * 0.03));
      light.lookAt(light.position.x + w.into.x, light.position.y - 0.15, light.position.z - w.into.y);
    });
    const area = lit.reduce((sum, w) => sum + w.width * (w.z1 - w.z0), 0);
    this.lamp.intensity = room ? day.lamp + (area < 0.8 && state.lighting !== "night" ? 1.8 : 0) : 0;
    this.lamp.color.set(state.lighting === "night" || state.lighting === "evening" ? "#ffdfba" : "#fff5e8");
    this.exposure.restart();
    this.room = room;
    this.matched = { key: `${room?.roomId}/${state.lighting}/${state.sky}`, usual: USUAL_MATCH[state.lighting] };
    this.reflections.forget();
    if (room) {
      const { minX, maxX, minY, maxY } = room.bounds;
      this.mirrors.hang(target.scene, new THREE.Box3(new THREE.Vector3(minX, room.floorZ, -maxY), new THREE.Vector3(maxX, room.ceilingZ, -minY)));
    } else this.mirrors.clear();
    this.target = target;
    this.light = null;
    if (room) {
      const rgb = (c: THREE.Color, k: number): Vec => [c.r * k, c.g * k, c.b * k];
      const travel = target.sun.target.position.clone().sub(target.sun.position).normalize();
      // By day the windows do the work wherever there are any.
      const lampShare = area >= 0.8 && (state.lighting === "midday" || state.lighting === "morning") ? EXPOSED.lampsByDay : 1;
      const sun = target.sun.castShadow && state.lighting !== "night" ? { power: rgb(target.sun.color, target.sun.intensity), dir: travel.toArray() as Vec } : undefined;
      this.light = {
        room,
        emitters: emittersOf(room, { window: rgb(new THREE.Color(day.window).lerp(new THREE.Color("#eaf1ff"), 0.5), day.power * (overcast ? 0.75 : 1)), lamps: rgb(this.lamp.color, this.lamp.intensity * lampShare), ...(sun ? { sun } : {}) }),
        surfaces: { floor: rgb(new THREE.Color(room.tones.floor), 0.85), wall: rgb(new THREE.Color(room.tones.walls), 0.92), ceiling: [0.85, 0.84, 0.82] },
      };
      // As a camera would, brighter for a dim room and darker for a small white one, but not all the way: a hall should still look dimmer.
      const lit = brightness(room, this.light.emitters, this.light.surfaces);
      this.metered = EXPOSED.exposure * Math.max(0.45, Math.min(1.9, Math.pow(EXPOSED.usual / Math.max(lit, 1e-3), 0.72)));
    }
    if (room) this.lamp.position.set((room.bounds.minX + room.bounds.maxX) / 2, room.ceilingZ - 0.7, -(room.bounds.minY + room.bounds.maxY) / 2);
  }

  leave() {
    this.group.visible = false;
    this.room = null;
    this.mirrors.clear();
  }

  /** Draws with shading in corners and under things; false when this machine can't, and nothing was drawn. */
  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera): boolean {
    try {
      const c = this.passes(scene, camera);
      const draw = () => {
        this.mirrors.draw(scene, camera);
        c.composer.render();
      };
      if (!this.room) {
        draw();
        return true;
      }
      const exposure = this.renderer.toneMappingExposure;
      this.reflections.ready(scene, this.room);
      this.renderer.toneMappingExposure *= this.match;
      try {
        this.reflections.within(scene, this.room, 1, LIVE_FILL, draw);
      } finally {
        this.renderer.toneMappingExposure = exposure;
      }
      return true;
    } catch (error) {
      console.warn("Room shading isn't available, so rooms are drawn without it.", error);
      this.failed = true;
      return false;
    }
  }

  private get match() {
    return this.matches.get(this.matched.key) ?? this.matched.usual;
  }

  /** Compares the finished exposure with the same view as drawn while moving, which goes nowhere near the canvas. */
  private compare(scene: THREE.Scene, camera: THREE.PerspectiveCamera, room: RoomInterior) {
    const { composer } = this.passes(scene, camera);
    composer.renderToScreen = false;
    try {
      this.reflections.within(scene, room, 1, LIVE_FILL, () => {
        this.mirrors.draw(scene, camera);
        composer.render();
      });
    } finally {
      composer.renderToScreen = true;
      this.renderer.setRenderTarget(null);
    }
    const { picture, share } = this.exposure.gathered;
    // The last pass only develops the picture: what it was given is what the exposure is measured against.
    const stops = this.meter.read(picture, share * this.metered) - this.meter.read(composer.writeBuffer.texture);
    this.matches.set(this.matched.key, Math.max(0.4, Math.min(2.5, 2 ** stops)));
  }

  /** The passes a frame is drawn with, made on first use and kept to the canvas's size. */
  private passes(scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    const size = this.renderer.getSize(new THREE.Vector2());
    const ratio = this.renderer.getPixelRatio();
    if (!this.composer) {
      const target = new THREE.WebGLRenderTarget(size.x * ratio, size.y * ratio, { type: THREE.HalfFloatType, samples: 4 });
      const composer = new EffectComposer(this.renderer, target);
      const render = new RenderPass(scene, camera);
      const ao = new SolidAOPass(scene, camera, size.x, size.y);
      ao.updateGtaoMaterial({ radius: 0.4, distanceExponent: 1.5, thickness: 0.6, scale: 1, samples: 16, screenSpaceRadius: false });
      ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 9, rings: 2, samples: 16 });
      ao.blendIntensity = 0.85;
      composer.addPass(render);
      composer.addPass(ao);
      composer.addPass(new OutputPass());
      this.composer = { composer, render, ao, size: new THREE.Vector2() };
    }
    const c = this.composer;
    const wanted = size.clone().multiplyScalar(ratio);
    if (!c.size.equals(wanted)) {
      c.composer.setPixelRatio(ratio);
      c.composer.setSize(size.x, size.y);
      c.size.copy(wanted);
    }
    c.render.scene = c.ao.scene = scene;
    c.render.camera = c.ao.camera = camera;
    return c;
  }

  /** Whether the long exposure of this view has all its samples. */
  get settled() {
    return this.exposure.done;
  }

  get gathered() {
    return this.exposure.count;
  }

  /** Whether there are enough of them for it to be on show. */
  get shown() {
    return this.exposure.count >= SHOWN_FROM;
  }

  /** The view has changed: whatever has been gathered is of the old one. */
  unsettle() {
    this.exposure.restart();
  }

  /**
   * Gathers samples of a view that's holding still, up to `upTo` in all, and
   * shows them over what's on the canvas. False when it can't, and nothing was drawn.
   */
  expose(scene: THREE.Scene, camera: THREE.PerspectiveCamera, upTo = FULL, fade = true): boolean {
    const { light, target } = this;
    if (!light || !target || this.failed) return false;
    const { hemi, sun, nightLights } = target;
    const lamps = nightLights.children.filter((o): o is THREE.PointLight => o instanceof THREE.PointLight);
    const was = { hemi: hemi.intensity, env: scene.environmentIntensity, lamp: this.lamp.intensity, windows: this.windows.map((w) => w.intensity), lamps: lamps.map((l) => l.intensity), auto: sun.shadow.autoUpdate, exposure: this.renderer.toneMappingExposure };
    try {
      const { ao } = this.passes(scene, camera);
      // Pictured in the light it has while the view moves.
      this.reflections.ready(scene, light.room);
      hemi.intensity *= EXPOSED.fill;
      this.renderer.toneMappingExposure *= this.metered;
      this.lamp.intensity = 0;
      for (const l of [...this.windows, ...lamps]) l.intensity = 0;
      // The sun's shadows are the same in every sample.
      sun.shadow.autoUpdate = false;
      if (this.exposure.count === 0) sun.shadow.needsUpdate = true;
      this.reflections.within(scene, light.room, 1 / this.metered, EXPOSED.env, () => this.exposure.expose(scene, camera, ao, light, upTo, fade, () => this.mirrors.draw(scene, camera)));
      return true;
    } catch (error) {
      console.warn("Room light can't be gathered here, so rooms are drawn without it.", error);
      this.failed = true;
      return false;
    } finally {
      hemi.intensity = was.hemi;
      scene.environmentIntensity = was.env;
      this.lamp.intensity = was.lamp;
      this.windows.forEach((w, i) => (w.intensity = was.windows[i]));
      lamps.forEach((l, i) => (l.intensity = was.lamps[i]));
      sun.shadow.autoUpdate = was.auto;
      this.renderer.toneMappingExposure = was.exposure;
      if (this.exposure.done && !this.failed) this.compare(scene, camera, light.room);
    }
  }

  failed = false;

  dispose() {
    this.composer?.ao.dispose();
    this.composer?.composer.dispose();
    this.composer = null;
    this.exposure.dispose();
    this.meter.dispose();
    this.mirrors.clear();
    this.reflections.dispose();
    this.lamp.dispose();
    for (const w of this.windows) w.dispose();
  }
}

/** Ambient occlusion from solid things only: glass would otherwise shade what's seen through it. */
class SolidAOPass extends GTAOPass {
  render(...args: Parameters<GTAOPass["render"]>) {
    const hidden: THREE.Object3D[] = [];
    this.scene.traverseVisible((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      // So would the sky, and leaves seen out of the window, which are cut out of flat cards.
      if (o.userData.noOcclusion || o.userData.cutout) return void hidden.push(o);
      const m = Array.isArray(o.material) ? o.material[0] : o.material;
      if (m?.transparent) hidden.push(o);
    });
    // Layers rather than visibility, which the pass itself puts back to what it saw.
    const masks = hidden.map((o) => o.layers.mask);
    for (const o of hidden) o.layers.disableAll();
    super.render(...args);
    hidden.forEach((o, i) => (o.layers.mask = masks[i]));
  }
}

/** Clears the outside's tint from the window glass while looking out through it, or puts it back. */
export function clearGlass(house: THREE.Object3D, inside: boolean) {
  const seen = new Set<THREE.Material>();
  house.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || Array.isArray(o.material)) return;
    const m = o.material as THREE.Material;
    if (!m.userData.windowGlass || seen.has(m)) return;
    seen.add(m);
    m.userData.outsideOpacity ??= m.opacity;
    m.opacity = inside ? 0.1 : m.userData.outsideOpacity;
  });
}

/**
 * Has the walls cast their shadows from both faces while looking round inside.
 * From their far faces alone, as is usual, a low sun behind a corner shows as
 * a bright line down it, where one wall's inner face meets the next.
 */
export function sealWalls(house: THREE.Object3D, inside: boolean) {
  house.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || !o.userData.shell) return;
    for (const m of [o.material].flat() as THREE.Material[]) m.shadowSide = inside ? THREE.DoubleSide : null;
  });
}

/**
 * Keeps the garden, seen through the windows, lit by the whole sky while the
 * rooms are not. `sky` is how strongly the sky lights things outside, or null
 * to put the garden back to the scene's own light. Call before `enter`.
 */
export function lightGarden(house: THREE.Object3D, scene: THREE.Scene, outside: { minX: number; minY: number; maxX: number; maxY: number }, sky: number | null) {
  const out = new Set<THREE.MeshStandardMaterial>();
  const indoors = new Set<THREE.Material>();
  const box = new THREE.Box3();
  house.updateMatrixWorld();
  house.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    box.setFromObject(o);
    const within = box.min.x > outside.minX - 1 && box.max.x < outside.maxX + 1 && -box.max.z > outside.minY - 1 && -box.min.z < outside.maxY + 1;
    for (const m of [o.material].flat() as THREE.Material[]) {
      if (within) indoors.add(m);
      else if (m instanceof THREE.MeshStandardMaterial) out.add(m);
    }
  });
  for (const m of out) {
    if (indoors.has(m)) continue;
    m.envMap = sky === null ? null : scene.environment;
    m.envMapIntensity = sky ?? 1;
  }
}
