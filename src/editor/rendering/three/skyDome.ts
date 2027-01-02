import * as THREE from "three";

/**
 * The sky: a dome shaded from the horizon to overhead, with drifts of cloud,
 * the sun's glow and a far line of trees where it meets the ground. The same
 * dome, without the sun's disc, is what the house's glass and metal reflect
 * and what fills its shadows, so the light always matches the sky on show.
 */

export interface SkyLook {
  zenith: string;
  horizon: string;
  /** The horizon and the clouds with the sun behind you, where they differ: low sun only warms its own side of the sky. */
  away?: { horizon: string; cloud: string };
  /** The far line of trees. */
  trees: string;
  /** What lies below the horizon, seen only in reflections and past the edge of the ground. */
  ground: string;
  sun: string;
  /** 0 clear, 1 covered. */
  cloud: number;
  cloudColour: string;
  /** Brightness of the sun's disc and glow; 0 hides them. */
  glow: number;
  /** Brightness of the sky as a whole. */
  power: number;
}

const VERTEX = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  // Turned with the camera but never nearer or further, and always behind everything.
  vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
  gl_Position = p.xyww;
}`;

const FRAGMENT = /* glsl */ `
uniform vec3 zenith, sunward, away, trees, ground, sunColour, cloudSunward, cloudAway, sunDir;
uniform float cloud, glow, power, disc;
varying vec3 vDir;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 6; i++) { s += a * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p; a *= 0.5; }
  return s;
}
void main() {
  vec3 d = normalize(vDir);
  float up = max(d.y, 0.0);
  float toSun = max(dot(d, sunDir), 0.0);
  float side = smoothstep(-0.55, 0.95, dot(normalize(d.xz + 1e-5), normalize(sunDir.xz + 1e-5)));
  vec3 horizon = mix(away, sunward, side);
  vec3 cloudColour = mix(cloudAway, cloudSunward, side);
  vec3 col = mix(horizon, zenith, 1.0 - pow(1.0 - up, 3.2));
  col += sunColour * glow * (0.10 * pow(toSun, 6.0) + 0.22 * pow(toSun, 60.0));
  col += sunColour * disc * glow * 9.0 * smoothstep(0.99955, 0.9998, toSun);
  if (d.y > 0.0) {
    vec2 p = d.xz / (d.y + 0.16) * 1.15 + 7.3;
    float body = fbm(p + 0.35 * fbm(p * 1.7));
    float cover = smoothstep(0.62 - cloud * 0.42, 0.92 - cloud * 0.3, body);
    // Lit from the sun's side: thinner towards it is brighter.
    float lit = clamp(0.62 + 1.7 * (body - fbm(p + sunDir.xz * 0.22 + 0.35 * fbm(p * 1.7))), 0.35, 1.15);
    vec3 c = cloudColour * mix(0.72, 1.06, lit) + sunColour * glow * 0.12 * pow(toSun, 4.0);
    col = mix(col, c, cover * smoothstep(0.015, 0.2, d.y) * 0.92);
  }
  // Two far lines of trees and hedgerow, the further one hazier.
  float az = atan(d.x, d.z);
  vec2 ring = vec2(cos(az), sin(az));
  float far = 0.020 + 0.022 * fbm(ring * 5.0 + 3.0) + 0.006 * noise(ring * 60.0);
  float near = 0.006 + 0.026 * smoothstep(0.35, 0.7, fbm(ring * 9.0 + 11.0)) + 0.008 * noise(ring * 90.0);
  float soft = 0.0018;
  col = mix(col, mix(trees, horizon, 0.62), smoothstep(far + soft, far - soft, d.y));
  col = mix(col, mix(trees, horizon, 0.36) * (0.9 + 0.2 * noise(ring * 140.0 + d.y * 90.0)), smoothstep(near + soft, near - soft, d.y));
  col = mix(col, mix(trees, horizon, 0.55), smoothstep(0.002, -0.01, d.y));
  col = mix(col, ground, smoothstep(-0.05, -0.3, d.y));
  gl_FragColor = vec4(col * power, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class SkyDome {
  readonly mesh: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;

  constructor() {
    const colour = () => ({ value: new THREE.Color() });
    this.mesh = new THREE.Mesh(
      new THREE.SphereGeometry(1, 48, 32),
      new THREE.ShaderMaterial({
        uniforms: {
          zenith: colour(),
          sunward: colour(),
          away: colour(),
          trees: colour(),
          ground: colour(),
          sunColour: colour(),
          cloudSunward: colour(),
          cloudAway: colour(),
          sunDir: { value: new THREE.Vector3(0, 1, 0) },
          cloud: { value: 0.3 },
          glow: { value: 1 },
          power: { value: 1 },
          disc: { value: 1 },
        },
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;
    this.mesh.raycast = () => {};
    this.mesh.userData.noOcclusion = true;
  }

  set(look: SkyLook, sun: THREE.Vector3) {
    const u = this.mesh.material.uniforms;
    u.zenith.value.set(look.zenith);
    u.sunward.value.set(look.horizon);
    u.away.value.set(look.away?.horizon ?? look.horizon);
    u.trees.value.set(look.trees);
    u.ground.value.set(look.ground);
    u.sunColour.value.set(look.sun);
    u.cloudSunward.value.set(look.cloudColour);
    u.cloudAway.value.set(look.away?.cloud ?? look.cloudColour);
    u.cloud.value = look.cloud;
    u.glow.value = look.glow;
    u.power.value = look.power;
    u.sunDir.value.copy(sun).normalize();
  }

  /** The sky as prefiltered light and reflections; the sun's disc is left out, as the sun is a light of its own. */
  environment(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
    const scene = new THREE.Scene();
    const parent = this.mesh.parent;
    const u = this.mesh.material.uniforms;
    scene.add(this.mesh);
    u.disc.value = 0;
    const pmrem = new THREE.PMREMGenerator(renderer);
    try {
      return pmrem.fromScene(scene, 0, 0.1, 10, { size: 256 });
    } finally {
      pmrem.dispose();
      u.disc.value = 1;
      scene.remove(this.mesh);
      parent?.add(this.mesh);
    }
  }

  dispose() {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
