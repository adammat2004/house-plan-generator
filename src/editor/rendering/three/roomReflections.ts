import * as THREE from "three";
import { pointInPolygon } from "@/domain/geometry/polygons";
import type { RoomInterior } from "./interiorModel";

/**
 * What shiny things in a room reflect: the room itself. Outdoors everything
 * reflects the sky, and indoors that turned taps, worktops and fridges into
 * black shapes with a horizon in them. Here the room is pictured all round
 * from its middle and its surfaces reflect that picture, shifted for where
 * each of them is, as if it were painted on the room's walls. The same
 * picture gives the even light that has bounced about many times.
 */

/** Shared by every material: the shader looks at it each frame, so it's changed in place. Plain numbers, as three would copy its own vectors. */
const ROOM = {
  min: { x: 1, y: 1, z: 1 },
  max: { x: -1, y: -1, z: -1 },
  eye: { x: 0, y: 0, z: 0 },
  /** How much of the picture's light falls on dull surfaces, as against how brightly it's mirrored in shiny ones. */
  fill: { x: 1, y: 1, z: 1 },
};

const DECLARED = /* glsl */ `
#ifdef USE_ENVMAP
	uniform vec3 roomMin;
	uniform vec3 roomMax;
	uniform vec3 roomEye;
	uniform vec3 roomFill;
	vec3 roomSpot() { return cameraPosition - ( vec4( vViewPosition, 0.0 ) * viewMatrix ).xyz; }
	bool inRoom( const in vec3 at ) { return all( greaterThan( at, roomMin ) ) && all( lessThan( at, roomMax ) ); }
	vec3 roomWard( const in vec3 way ) {
		vec3 at = roomSpot();
		if ( ! inRoom( at ) ) return way;
		vec3 safe = mix( way, vec3( 1e-4 ), lessThan( abs( way ), vec3( 1e-4 ) ) );
		vec3 far = max( ( roomMax - at ) / safe, ( roomMin - at ) / safe );
		return at + safe * min( far.x, min( far.y, far.z ) ) - roomEye;
	}
#endif
`;
const DULL = "return PI * envMapColor.rgb * envMapIntensity;";
const SHINY = "reflectVec = transformDirectionByInverseViewMatrix( reflectVec, viewMatrix );";

/** three's reflections, for a room as well as the sky. Left as it was if three has changed it. */
export function roomReflecting(source: string): string {
  if (source.includes("roomWard") || !source.includes(DULL) || !source.includes(SHINY)) return source;
  return DECLARED + source.replace(DULL, `return PI * envMapColor.rgb * envMapIntensity * ( inRoom( roomSpot() ) ? roomFill.x : 1.0 );`).replace(SHINY, `${SHINY}\n\t\t\treflectVec = roomWard( reflectVec );`);
}

THREE.ShaderChunk.envmap_physical_pars_fragment = roomReflecting(THREE.ShaderChunk.envmap_physical_pars_fragment);
Object.assign(THREE.ShaderLib.physical.uniforms, { roomMin: { value: ROOM.min }, roomMax: { value: ROOM.max }, roomEye: { value: ROOM.eye }, roomFill: { value: ROOM.fill } });

/** Where the picture is taken from: the middle of the room, or by a window where that's outside it, as in an L. */
const eyeOf = (room: RoomInterior) => {
  const { minX, maxX, minY, maxY } = room.bounds;
  const middle = { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
  const inside = room.clear.some((p) => pointInPolygon(p, middle));
  const w = room.windows[0];
  const at = inside || !w ? middle : { x: w.at.x + w.into.x * 0.8, y: w.at.y + w.into.y * 0.8 };
  return { x: at.x, y: room.floorZ + Math.min(1.5, (room.ceilingZ - room.floorZ) / 2), z: -at.y };
};

/** Has what's in the room reflect it, or with null nothing. */
function bound(room: RoomInterior | null, fill: number) {
  // A little over, so the walls themselves are in it.
  const over = 0.06;
  const b = room?.bounds;
  Object.assign(ROOM.min, b ? { x: b.minX - over, y: room.floorZ - over, z: -b.maxY - over } : { x: 1, y: 1, z: 1 });
  Object.assign(ROOM.max, b ? { x: b.maxX + over, y: room.ceilingZ + over, z: -b.minY + over } : { x: -1, y: -1, z: -1 });
  if (room) Object.assign(ROOM.eye, eyeOf(room));
  ROOM.fill.x = fill;
}

/** As fine as the sky's own, so no material has to be made twice. */
const SIZE = 256;

export class RoomReflections {
  private cube: THREE.WebGLCubeRenderTarget | null = null;
  private camera: THREE.CubeCamera | null = null;
  private light: THREE.WebGLRenderTarget | null = null;
  private stale = true;

  constructor(private readonly renderer: THREE.WebGLRenderer) {}

  /** The room, or something in it, has changed. */
  forget() {
    this.stale = true;
  }

  /** Takes the room's picture if there's none of how it is now, as the scene is lit at this moment. */
  ready(scene: THREE.Scene, room: RoomInterior) {
    if (this.stale) this.take(scene, room);
  }

  /** Draws with the room reflected in its shiny things, `strength` times as bright as in its picture. */
  within(scene: THREE.Scene, room: RoomInterior, strength: number, fill: number, draw: () => void) {
    this.ready(scene, room);
    const was = { environment: scene.environment, intensity: scene.environmentIntensity };
    if (this.light) {
      scene.environment = this.light.texture;
      scene.environmentIntensity = strength;
      bound(room, fill);
    }
    try {
      draw();
    } finally {
      bound(null, 1);
      scene.environment = was.environment;
      scene.environmentIntensity = was.intensity;
    }
  }

  private take(scene: THREE.Scene, room: RoomInterior) {
    this.stale = false;
    const { renderer } = this;
    this.cube ??= new THREE.WebGLCubeRenderTarget(SIZE, { type: THREE.HalfFloatType });
    this.camera ??= new THREE.CubeCamera(0.1, 200, this.cube);
    const eye = eyeOf(room);
    this.camera.position.set(eye.x, eye.y, eye.z);
    const target = renderer.getRenderTarget();
    const auto = renderer.autoClear;
    renderer.autoClear = true;
    this.camera.update(renderer, scene);
    renderer.autoClear = auto;
    renderer.setRenderTarget(target);
    const pmrem = new THREE.PMREMGenerator(renderer);
    const old = this.light;
    this.light = pmrem.fromCubemap(this.cube.texture);
    pmrem.dispose();
    old?.dispose();
  }

  dispose() {
    this.cube?.dispose();
    this.light?.dispose();
    this.cube = this.light = null;
    this.camera = null;
  }
}
