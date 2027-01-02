import * as THREE from "three";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";

/** What a picture is measured at: enough spots to be fair, few enough to read back at once. */
const SPOTS = { w: 48, h: 27 };
/** Stops either side of middling that a spot can be. */
const RANGE = 10;

/**
 * How bright a picture is overall, in stops, as an eye would judge it: the
 * middle of its spots' stops, so a window or a lamp in view counts for no
 * more than the space it takes.
 */
export class Meter {
  private readonly small = new THREE.WebGLRenderTarget(SPOTS.w, SPOTS.h, { depthBuffer: false });
  private readonly bytes = new Uint8Array(SPOTS.w * SPOTS.h * 4);
  private readonly quad = new FullScreenQuad(
    new THREE.ShaderMaterial({
      uniforms: { picture: { value: null }, share: { value: 1 } },
      vertexShader: /* glsl */ `varying vec2 at; void main() { at = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D picture;
        uniform float share;
        varying vec2 at;
        void main() {
          float light = dot(texture2D(picture, at).rgb * share, vec3(0.2126, 0.7152, 0.0722));
          float stops = clamp(log2(max(light, 1e-6)) / ${(RANGE * 2).toFixed(1)} + 0.5, 0.0, 0.99999) * 255.0;
          gl_FragColor = vec4(floor(stops) / 255.0, fract(stops), 0.0, 1.0);
        }`,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    }),
  );

  constructor(private readonly renderer: THREE.WebGLRenderer) {}

  /** `share`: what the picture is multiplied by to be at its own brightness. */
  read(picture: THREE.Texture, share = 1): number {
    const { renderer } = this;
    const { uniforms } = this.quad.material as THREE.ShaderMaterial;
    uniforms.picture.value = picture;
    uniforms.share.value = share;
    const target = renderer.getRenderTarget();
    renderer.setRenderTarget(this.small);
    this.quad.render(renderer);
    renderer.readRenderTargetPixels(this.small, 0, 0, SPOTS.w, SPOTS.h, this.bytes);
    renderer.setRenderTarget(target);
    return middleStops(this.bytes);
  }

  dispose() {
    this.small.dispose();
    (this.quad.material as THREE.Material).dispose();
    this.quad.dispose();
  }
}

/** The mean of the middle half of the spots, from their bytes. */
export function middleStops(bytes: Uint8Array): number {
  const stops: number[] = [];
  for (let i = 0; i < bytes.length; i += 4) stops.push(((bytes[i] + bytes[i + 1] / 255) / 255 - 0.5) * RANGE * 2);
  stops.sort((a, b) => a - b);
  const middle = stops.slice(Math.floor(stops.length / 4), Math.ceil((stops.length * 3) / 4));
  return middle.reduce((sum, s) => sum + s, 0) / middle.length;
}
