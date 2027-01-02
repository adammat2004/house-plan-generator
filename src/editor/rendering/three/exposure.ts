import * as THREE from "three";
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";
import type { RoomInterior } from "./interiorModel";
import { lightSample, type Emitter, type Glow, type Surfaces } from "./roomLight";

/**
 * A room drawn as a long exposure: many quick pictures, each lit from one
 * spot on a window or lamp and by one bounce off the room, and each a
 * fraction of a pixel aside, averaged. One alone is harsh and noisy; together
 * they have soft shadows, colour thrown up off the floor and smooth edges.
 * Only for a view that's holding still; `InteriorLook` draws it while it moves.
 */

/** Enough samples to show, and to call finished. */
export const SHOWN_FROM = 16;
export const FULL = 112;
/** By when it has wholly taken over from what was on show. */
const TAKEN_OVER = 76;

/** How much of the exposure shows after so many samples: little of it while it's still unsteady, so it doesn't shimmer. */
export function easeIn(count: number): number {
  const t = Math.max(0, Math.min(1, (count - SHOWN_FROM + 2) / (TAKEN_OVER - SHOWN_FROM + 2)));
  return t * t * (3 - 2 * t);
}

/** What lights the room being exposed. */
export interface ExposureLight {
  room: RoomInterior;
  emitters: Emitter[];
  surfaces: Surfaces;
}

/** How far behind its spot each light sits, so what's right beside it isn't burnt out. */
const SET_BACK = 0.25;
const WHITE = new THREE.Color("#ffffff");

export class Exposure {
  /** In the scene all the time while inside, dark when not exposing: a changing number of lights would recompile every material. */
  readonly group = new THREE.Group();
  private readonly direct = spot();
  private readonly bounced = spot();
  private readonly frame = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
  private readonly shaded = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  private readonly sum = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  private before: THREE.FramebufferTexture | null = null;
  private readonly noises: THREE.DataTexture[];
  private readonly add: FullScreenQuad;
  private readonly show: FullScreenQuad;
  private readonly size = new THREE.Vector2();
  count = 0;

  constructor(private readonly renderer: THREE.WebGLRenderer) {
    for (const light of [this.direct, this.bounced]) this.group.add(light, light.target);
    const rnd = random(5);
    // A different grain each time, so the shading's own noise averages away as well.
    this.noises = Array.from({ length: 16 }, () => {
      const data = new Uint8Array(32 * 32 * 4);
      for (let i = 0; i < 32 * 32; i++) {
        const angle = rnd() * Math.PI * 2;
        data.set([(Math.cos(angle) * 0.5 + 0.5) * 255, (Math.sin(angle) * 0.5 + 0.5) * 255, 128, rnd() * 255], i * 4);
      }
      const noise = new THREE.DataTexture(data, 32, 32);
      noise.wrapS = noise.wrapT = THREE.RepeatWrapping;
      noise.needsUpdate = true;
      return noise;
    });
    const vertexShader = /* glsl */ `varying vec2 at; void main() { at = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
    this.add = new FullScreenQuad(
      new THREE.ShaderMaterial({
        uniforms: { frame: { value: this.shaded.texture } },
        vertexShader,
        // A glint that lands on one sample alone would leave a speck.
        fragmentShader: /* glsl */ `uniform sampler2D frame; varying vec2 at; void main() { gl_FragColor = vec4(min(texture2D(frame, at).rgb, vec3(5.0)), 1.0); }`,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneFactor,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    this.show = new FullScreenQuad(
      new THREE.ShaderMaterial({
        uniforms: { sum: { value: this.sum.texture }, before: { value: null }, share: { value: 1 }, blend: { value: 1 } },
        vertexShader,
        fragmentShader: /* glsl */ `
          uniform sampler2D sum;
          uniform sampler2D before;
          uniform float share;
          uniform float blend;
          varying vec2 at;
          void main() {
            gl_FragColor = vec4(texture2D(sum, at).rgb * share, 1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
            // The picture from while it was moving is on the canvas as it was shown.
            if (blend < 1.0) gl_FragColor.rgb = mix(texture2D(before, at).rgb, gl_FragColor.rgb, blend);
          }`,
        depthTest: false,
        depthWrite: false,
      }),
    );
  }

  /** The samples so far, and what makes their sum a picture. */
  get gathered() {
    return { picture: this.sum.texture, share: 1 / Math.max(this.count, 1) };
  }

  get done() {
    return this.count >= FULL;
  }

  /** Starts again. The canvas keeps what it shows until there's enough to replace it. */
  restart() {
    this.count = 0;
    this.direct.intensity = this.bounced.intensity = 0;
  }

  /**
   * Adds samples until `upTo`, and shows them once there are enough. `fade`
   * eases in from what's on the canvas; a still has nothing there to ease from.
   */
  expose(scene: THREE.Scene, camera: THREE.PerspectiveCamera, ao: GTAOPass, light: ExposureLight, upTo: number, fade: boolean, before: () => void = () => undefined) {
    const { renderer } = this;
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    if (!this.size.equals(size)) {
      for (const target of [this.frame, this.shaded, this.sum]) target.setSize(size.x, size.y);
      this.size.copy(size);
      this.before?.dispose();
      this.before = null;
      this.count = 0;
    }
    const clear = { colour: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha(), auto: renderer.autoClear };
    if (this.count === 0) {
      if (fade) {
        this.before ??= new THREE.FramebufferTexture(size.x, size.y);
        renderer.setRenderTarget(null);
        renderer.copyFramebufferToTexture(this.before);
      }
      renderer.setRenderTarget(this.sum);
      renderer.setClearColor(0x000000, 0);
      renderer.clear();
      renderer.setClearColor(clear.colour, clear.alpha);
    }
    const view = camera.view?.enabled ? { ...camera.view } : null;
    const [w, h] = view ? [view.fullWidth, view.fullHeight] : [size.x, size.y];
    const pixel = w / size.x;
    const noise = ao.gtaoMaterial.uniforms.tNoise.value;
    const denoise = ao.pdMaterial.uniforms.radius.value;
    const { blendIntensity } = ao;
    // Much of the shade in corners is now the light's own.
    ao.blendIntensity = 0.6;
    const rnd = random(this.count * 7919 + 17);
    const last = Math.min(upTo, FULL);
    for (; this.count < last; this.count++) {
      const i = this.count;
      const sample = lightSample(light.room, light.emitters, light.surfaces, i, rnd);
      place(this.direct, sample.direct);
      place(this.bounced, sample.bounced);
      // A slightly different aim each time smooths the edges.
      const [dx, dy] = [(((i + 1) * 0.7548776662) % 1) - 0.5, (((i + 1) * 0.5698402909) % 1) - 0.5];
      camera.setViewOffset(w, h, (view?.offsetX ?? 0) + dx * pixel, (view?.offsetY ?? 0) + dy * pixel, view?.width ?? w, view?.height ?? h);
      before();
      renderer.setRenderTarget(this.frame);
      renderer.autoClear = true;
      renderer.render(scene, camera);
      ao.gtaoMaterial.uniforms.tNoise.value = this.noises[i % this.noises.length];
      ao.pdMaterial.uniforms.radius.value = 2;
      ao.render(renderer, this.shaded, this.frame, 0, false);
      renderer.autoClear = false;
      renderer.setRenderTarget(this.sum);
      this.add.render(renderer);
    }
    ao.gtaoMaterial.uniforms.tNoise.value = noise;
    ao.pdMaterial.uniforms.radius.value = denoise;
    ao.blendIntensity = blendIntensity;
    if (view) camera.setViewOffset(view.fullWidth, view.fullHeight, view.offsetX, view.offsetY, view.width, view.height);
    else camera.clearViewOffset();
    this.direct.intensity = this.bounced.intensity = 0;
    renderer.setRenderTarget(null);
    if (this.count >= SHOWN_FROM || !fade) {
      const { uniforms } = this.show.material as THREE.ShaderMaterial;
      uniforms.share.value = 1 / this.count;
      uniforms.before.value = this.before;
      uniforms.blend.value = fade && this.before ? easeIn(this.count) : 1;
      this.show.render(renderer);
    }
    renderer.autoClear = clear.auto;
  }

  dispose() {
    for (const target of [this.frame, this.shaded, this.sum]) target.dispose();
    this.before?.dispose();
    for (const noise of this.noises) noise.dispose();
    for (const quad of [this.add, this.show]) {
      (quad.material as THREE.Material).dispose();
      quad.dispose();
    }
    this.direct.dispose();
    this.bounced.dispose();
  }
}

/** A light over a half-sphere, fading to the sides as a bright patch does. */
function spot(): THREE.SpotLight {
  const light = new THREE.SpotLight(WHITE, 0, 0, Math.PI / 2, 1, 2);
  light.castShadow = true;
  light.shadow.mapSize.setScalar(1024);
  light.shadow.focus = 0.86;
  light.shadow.bias = -0.0006;
  light.shadow.normalBias = 0.025;
  light.shadow.radius = 1.5;
  light.shadow.camera.near = SET_BACK + 0.03;
  light.shadow.camera.far = 24;
  // Drawn only when it lights something.
  light.shadow.autoUpdate = false;
  light.shadow.needsUpdate = true;
  return light;
}

function place(light: THREE.SpotLight, glow: Glow | null) {
  const strongest = glow ? Math.max(...glow.power) : 0;
  light.intensity = strongest;
  if (!glow || !strongest) return;
  light.color.setRGB(glow.power[0] / strongest, glow.power[1] / strongest, glow.power[2] / strongest);
  const [dx, dy, dz] = glow.dir;
  light.position.set(glow.at[0] - dx * SET_BACK, glow.at[1] - dy * SET_BACK, glow.at[2] - dz * SET_BACK);
  light.target.position.set(glow.at[0] + dx, glow.at[1] + dy, glow.at[2] + dz);
  light.updateMatrixWorld();
  light.target.updateMatrixWorld();
  light.shadow.needsUpdate = true;
}

export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
