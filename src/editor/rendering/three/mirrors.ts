import * as THREE from "three";

/**
 * Mirrors that show the room. Before a view is drawn, what each mirror in it
 * would show is drawn from behind the glass, and laid on the glass. Only the
 * nearest few in sight, and only inside: from outside they're pale panels.
 */

/** Most mirrors drawn for one view. */
const MOST = 2;
/** The sharpness of what they show, as a share of the view's own. */
const SHARPNESS = 0.8;

interface Mirror {
  mesh: THREE.Mesh;
  plain: THREE.Material | THREE.Material[];
  /** Its middle, the way it faces, and how far it reaches. */
  at: THREE.Vector3;
  normal: THREE.Vector3;
  reach: number;
  shown: THREE.ShaderMaterial;
  target: THREE.WebGLRenderTarget | null;
}

/** A flat pane's middle, the way it faces (into `room`) and its reach, or null when it isn't flat. */
export function paneOf(mesh: THREE.Mesh, room: THREE.Vector3): Pick<Mirror, "at" | "normal" | "reach"> | null {
  mesh.updateWorldMatrix(true, false);
  const p = mesh.geometry.attributes.position;
  const index = mesh.geometry.index;
  const corner = (i: number, v: THREE.Vector3) => v.fromBufferAttribute(p, index ? index.getX(i) : i).applyMatrix4(mesh.matrixWorld);
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  // The way its biggest faces look, whichever side they're on.
  const normal = new THREE.Vector3();
  const count = index?.count ?? p.count;
  let area = 0;
  for (let i = 0; i < count; i += 3) {
    corner(i, a);
    const face = corner(i + 1, b).sub(a).cross(corner(i + 2, c).sub(a));
    area += face.length();
    normal.addScaledVector(face, face.dot(normal) < 0 ? -1 : 1);
  }
  if (!area || normal.length() < area * 0.6) return null;
  normal.normalize();
  // From its broad faces alone: its edges would tilt it, and everything it shows with it.
  const broad = new THREE.Vector3();
  for (let i = 0; i < count; i += 3) {
    corner(i, a);
    const face = corner(i + 1, b).sub(a).cross(corner(i + 2, c).sub(a));
    const along = face.dot(normal);
    if (Math.abs(along) > face.length() * 0.9) broad.addScaledVector(face, Math.sign(along));
  }
  if (broad.lengthSq() > 0) normal.copy(broad).normalize();
  const box = new THREE.Box3();
  for (let i = 0; i < count; i++) box.expandByPoint(corner(i, a));
  const at = box.getCenter(new THREE.Vector3());
  if (room.clone().sub(at).dot(normal) < 0) normal.negate();
  // The front of the glass.
  let front = -Infinity;
  let back = Infinity;
  for (let i = 0; i < count; i++) {
    const d = corner(i, a).sub(at).dot(normal);
    front = Math.max(front, d);
    back = Math.min(back, d);
  }
  const reach = box.getSize(a).length() / 2;
  return front - back > 0.03 ? null : { at: at.addScaledVector(normal, front), normal, reach };
}

/** Whether a mesh is mirror glass: one of the library's, or one made with the room. */
function isMirror(o: THREE.Object3D): o is THREE.Mesh {
  if (!(o instanceof THREE.Mesh) || Array.isArray(o.material)) return false;
  return o.userData.mirror === true || (o.material.userData.part === "glass" && !o.material.transparent && !!o.userData.sharedAsset);
}

export class Mirrors {
  private all: Mirror[] = [];
  private readonly camera = new THREE.PerspectiveCamera();
  private readonly seen = new THREE.Frustum();

  constructor(private readonly renderer: THREE.WebGLRenderer) {}

  /** Finds the mirrors in a room, between two of its corners. */
  hang(scene: THREE.Scene, room: THREE.Box3) {
    this.clear();
    const middle = room.getCenter(new THREE.Vector3());
    const near = room.clone().expandByScalar(0.1);
    const found: THREE.Mesh[] = [];
    scene.traverse((o) => void (isMirror(o) && found.push(o)));
    for (const mesh of found) {
      const pane = paneOf(mesh, middle);
      if (!pane || !near.containsPoint(pane.at)) continue;
      const shown = new THREE.ShaderMaterial({
        uniforms: { view: { value: null }, onto: { value: new THREE.Matrix4() } },
        vertexShader: /* glsl */ `
          uniform mat4 onto;
          varying vec4 spot;
          void main() {
            vec4 world = modelMatrix * vec4( position, 1.0 );
            spot = onto * world;
            gl_Position = projectionMatrix * viewMatrix * world;
          }`,
        // Silvered glass takes a little of the light, and a shade more of the red.
        fragmentShader: /* glsl */ `
          uniform sampler2D view;
          varying vec4 spot;
          void main() {
            gl_FragColor = vec4( texture2DProj( view, spot ).rgb * vec3( 0.9, 0.93, 0.92 ), 1.0 );
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
      });
      // Freed here, not with the house it's hung in.
      shown.userData.sharedAsset = true;
      this.all.push({ mesh, plain: mesh.material, ...pane, shown, target: null });
    }
  }

  /** Draws what the mirrors in sight show. Call before drawing the view itself. */
  draw(scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    if (!this.all.length) return;
    const { renderer } = this;
    camera.updateMatrixWorld();
    const eye = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
    this.seen.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const lit = this.all
      .filter((m) => eye.clone().sub(m.at).dot(m.normal) > 0.02 && this.seen.intersectsSphere(new THREE.Sphere(m.at, m.reach)))
      .sort((a, b) => b.reach / b.at.distanceTo(eye) - a.reach / a.at.distanceTo(eye))
      .slice(0, MOST);
    const size = renderer.getDrawingBufferSize(new THREE.Vector2()).multiplyScalar(SHARPNESS).round();
    const was = { target: renderer.getRenderTarget(), auto: renderer.autoClear };
    renderer.autoClear = true;
    for (const m of this.all) {
      m.mesh.material = lit.includes(m) ? m.shown : m.plain;
      if (!lit.includes(m)) continue;
      m.target ??= new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: 4 });
      if (m.target.width !== size.x || m.target.height !== size.y) m.target.setSize(size.x, size.y);
      behind(this.camera, camera, m.at, m.normal);
      m.shown.uniforms.onto.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(camera.projectionMatrix).multiply(this.camera.matrixWorldInverse);
      m.mesh.visible = false;
      renderer.setRenderTarget(m.target);
      renderer.render(scene, this.camera);
      m.mesh.visible = true;
      m.shown.uniforms.view.value = m.target.texture;
    }
    renderer.setRenderTarget(was.target);
    renderer.autoClear = was.auto;
  }

  /** Makes them plain panels again. */
  clear() {
    for (const m of this.all) {
      m.mesh.material = m.plain;
      m.target?.dispose();
      m.shown.dispose();
    }
    this.all = [];
  }
}

/** Puts `to` where `from` would be seen in a mirror at `at` facing `normal`, seeing only what's in front of the glass. */
export function behind(to: THREE.PerspectiveCamera, from: THREE.PerspectiveCamera, at: THREE.Vector3, normal: THREE.Vector3) {
  const eye = new THREE.Vector3().setFromMatrixPosition(from.matrixWorld);
  const turn = new THREE.Matrix4().extractRotation(from.matrixWorld);
  const ahead = new THREE.Vector3(0, 0, -1).applyMatrix4(turn).reflect(normal);
  to.position.copy(eye).addScaledVector(normal, -2 * eye.clone().sub(at).dot(normal));
  to.up.set(0, 1, 0).applyMatrix4(turn).reflect(normal);
  to.lookAt(to.position.clone().add(ahead));
  to.near = from.near;
  to.far = from.far;
  to.updateMatrixWorld();
  to.projectionMatrix.copy(from.projectionMatrix);
  // The near plane laid along the glass, so the wall behind it isn't in the way (Lengyel's oblique clipping).
  const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, at).applyMatrix4(to.matrixWorldInverse);
  const clip = new THREE.Vector4(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
  const e = to.projectionMatrix.elements;
  const q = new THREE.Vector4((Math.sign(clip.x) + e[8]) / e[0], (Math.sign(clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
  clip.multiplyScalar(2 / clip.dot(q));
  [e[2], e[6], e[10], e[14]] = [clip.x, clip.y, clip.z + 1, clip.w];
  to.projectionMatrixInverse.copy(to.projectionMatrix).invert();
}
