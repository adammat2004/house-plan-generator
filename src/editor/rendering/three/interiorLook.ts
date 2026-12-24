import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { RectAreaLightUniformsLib } from "three/examples/jsm/lights/RectAreaLightUniformsLib.js";
import type { RoomInterior } from "./interiorModel";
import type { Lighting, LightTarget, Sky } from "./sceneBuilder";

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
  evening: { window: "#ffd9b5", power: 4.5, fill: 1, bounce: "#cdb7a0", env: 0.3, lamp: 3.4, exposure: 1.2 },
  night: { window: "#8ea6d6", power: 0.25, fill: 0.3, bounce: "#b09a80", env: 0.3, lamp: 5, exposure: 1.1 },
};

let areaLightsReady = false;

export class InteriorLook {
  private readonly windows: THREE.RectAreaLight[] = [];
  private readonly lamp = new THREE.PointLight("#ffe9cd", 0, 9, 1.4);
  private composer: { composer: EffectComposer; render: RenderPass; ao: GTAOPass; size: THREE.Vector2 } | null = null;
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
    this.group.add(this.lamp);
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
    this.lamp.color.set(state.lighting === "night" || state.lighting === "evening" ? "#ffd3a0" : "#ffefdb");
    if (room) this.lamp.position.set((room.bounds.minX + room.bounds.maxX) / 2, room.ceilingZ - 0.7, -(room.bounds.minY + room.bounds.maxY) / 2);
  }

  leave() {
    this.group.visible = false;
  }

  /** Draws with shading in corners and under things; false when this machine can't, and nothing was drawn. */
  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera): boolean {
    try {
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
      c.composer.render();
      return true;
    } catch (error) {
      console.warn("Room shading isn't available, so rooms are drawn without it.", error);
      this.failed = true;
      return false;
    }
  }

  failed = false;

  dispose() {
    this.composer?.ao.dispose();
    this.composer?.composer.dispose();
    this.composer = null;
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
