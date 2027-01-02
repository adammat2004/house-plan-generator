import * as THREE from "three";
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";

/**
 * Draws a scene as a finished picture: smoothed edges, then the soft shade
 * that gathers where surfaces meet (under eaves, in reveals, at the foot of
 * walls), then the tone curve. Leaves are cut out of flat cards, so they go
 * into the shade's depth with their cut-outs, and things marked
 * `noOcclusion` (the sky, blades of grass) stay out of it.
 */

/** Objects whose shape comes from an alpha map are on this layer as well as the usual one. */
export const CUTOUT_LAYER = 3;

class ShadePass extends GTAOPass {
  private readonly cutout = new THREE.ShaderMaterial({
    uniforms: { alphaMap: { value: null } },
    vertexShader: /* glsl */ `
      varying vec2 vUv2;
      void main() {
        vUv2 = uv;
        #include <begin_vertex>
        #include <project_vertex>
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D alphaMap;
      varying vec2 vUv2;
      void main() {
        if (texture2D(alphaMap, vUv2).g < 0.4) discard;
        gl_FragColor = vec4(0.5, 0.5, 1.0, 1.0);
      }`,
    side: THREE.DoubleSide,
  });
  private hidden: THREE.Object3D[] = [];

  _overrideVisibility() {
    this.hidden = [];
    this.scene.traverseVisible((o) => {
      const drawn = o as THREE.Object3D & { isPoints?: boolean; isLine?: boolean };
      if (o.userData.noOcclusion || o.userData.cutout || drawn.isPoints || drawn.isLine) this.hidden.push(o);
    });
    for (const o of this.hidden) o.visible = false;
  }

  _restoreVisibility() {
    for (const o of this.hidden) o.visible = true;
    this.hidden = [];
  }

  _renderOverride(renderer: THREE.WebGLRenderer, material: THREE.Material, target: THREE.WebGLRenderTarget, clearColour: number, clearAlpha: number) {
    const base = GTAOPass.prototype as unknown as { _renderOverride(...args: unknown[]): void };
    base._renderOverride.call(this, renderer, material, target, clearColour, clearAlpha);
    // Then the leaves, on their own layer, over the same depth.
    const cutouts = this.hidden.filter((o) => o.userData.cutout);
    if (!cutouts.length) return;
    const layers = this.camera.layers.mask;
    const { autoClear } = renderer;
    const { autoUpdate } = renderer.shadowMap;
    const { overrideMaterial, background } = this.scene;
    this.camera.layers.set(CUTOUT_LAYER);
    renderer.autoClear = false;
    renderer.shadowMap.autoUpdate = false;
    this.scene.overrideMaterial = this.cutout;
    this.scene.background = null;
    renderer.setRenderTarget(target);
    // One shape of leaf at a time.
    const maps = new Map<THREE.Texture, THREE.Object3D[]>();
    for (const o of cutouts) {
      const map = ((o as THREE.Mesh).material as THREE.MeshStandardMaterial).alphaMap;
      if (map) maps.set(map, [...(maps.get(map) ?? []), o]);
    }
    for (const [map, of] of maps) {
      this.cutout.uniforms.alphaMap.value = map;
      for (const o of of) o.visible = true;
      renderer.render(this.scene, this.camera);
      for (const o of of) o.visible = false;
    }
    this.scene.overrideMaterial = overrideMaterial;
    this.scene.background = background;
    renderer.shadowMap.autoUpdate = autoUpdate;
    renderer.autoClear = autoClear;
    this.camera.layers.mask = layers;
  }

  dispose() {
    super.dispose();
    this.cutout.dispose();
  }
}

export class Picture {
  private readonly target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
  private readonly shaded = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  private readonly output = new OutputPass();
  private shade: ShadePass | null = null;
  private size = { w: 0, h: 0 };
  /** Whether corners gather shade; off on machines that can't keep up. */
  shading = true;

  constructor(private readonly renderer: THREE.WebGLRenderer) {
    this.output.renderToScreen = true;
  }

  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    const { renderer } = this;
    const at = renderer.getDrawingBufferSize(new THREE.Vector2());
    if (!this.shade) {
      this.shade = new ShadePass(scene, camera, at.x, at.y);
      this.shade.updateGtaoMaterial({ radius: 0.7, distanceExponent: 1.4, thickness: 1.2, scale: 1.15, samples: 12, distanceFallOff: 1, screenSpaceRadius: false });
      this.shade.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, radiusExponent: 1.5, rings: 2, samples: 12 });
      this.shade.blendIntensity = 0.9;
    }
    if (this.size.w !== at.x || this.size.h !== at.y) {
      this.size = { w: at.x, h: at.y };
      this.target.setSize(at.x, at.y);
      this.shaded.setSize(at.x, at.y);
      this.shade.setSize(at.x, at.y);
    }
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(scene, camera);
    if (this.shading) {
      this.shade.scene = scene;
      this.shade.camera = camera;
      this.shade.render(renderer, this.shaded, this.target, 0, false);
    }
    this.output.render(renderer, this.shaded, this.shading ? this.shaded : this.target, 0, false);
    renderer.setRenderTarget(null);
  }

  dispose() {
    this.target.dispose();
    this.shaded.dispose();
    this.output.dispose();
    this.shade?.dispose();
  }
}
