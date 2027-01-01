import * as THREE from "three";

/**
 * Draws a house's many small boxes in a few goes. A mansion is thousands of
 * them, each of which would otherwise be handed to the graphics card on its
 * own, several times a frame; here those that share a material are joined
 * into one shape. The boxes themselves stay where they were, no longer drawn
 * but still found by a click (`PICK_LAYER`), so picking, outlines and the
 * exported model are as before.
 */

/** Where the boxes drawn as part of a batch are: seen by rays that ask for it, never by a camera. */
export const PICK_LAYER = 4;

const NONE = () => {};

const opaque = (m: THREE.Material) => !m.transparent;

/** Boxes that never move by themselves are marked `userData.still` as they're made. */
function joinable(o: THREE.Object3D): o is THREE.Mesh {
  return o instanceof THREE.Mesh && !!o.userData.still && o.visible && !o.children.length && [o.material].flat().every(opaque);
}

interface Part {
  mesh: THREE.Mesh;
  /** Which corners of it, as they come in its index. */
  start: number;
  count: number;
}

interface Bucket {
  material: THREE.Material;
  castShadow: boolean;
  receiveShadow: boolean;
  parts: Part[];
}

const sizeOf = (g: THREE.BufferGeometry) => g.index?.count ?? g.attributes.position.count;

/**
 * Joins the still boxes directly in `house` by material. Called again it
 * starts over: a piece of furniture named in `loose` is drawn by itself, so
 * it can be moved about.
 */
export function batch(house: THREE.Object3D, loose: ReadonlySet<string> = new Set()) {
  for (const o of [...house.children]) {
    if (!o.userData.batched) continue;
    house.remove(o);
    (o as THREE.Mesh).geometry.dispose();
  }
  const buckets = new Map<string, Bucket>();
  for (const o of house.children) {
    if (!joinable(o)) {
      if (o instanceof THREE.Mesh && Array.isArray(o.material) && !(o instanceof THREE.InstancedMesh)) gatherFaces(o);
      continue;
    }
    if (loose.has(o.userData.furnitureId)) {
      o.layers.set(0);
      continue;
    }
    o.layers.set(PICK_LAYER);
    o.updateMatrix();
    const put = (material: THREE.Material | undefined, start: number, count: number) => {
      if (!material || !count) return;
      const key = `${material.uuid}/${o.castShadow}/${o.receiveShadow}`;
      let bucket = buckets.get(key);
      if (!bucket) buckets.set(key, (bucket = { material, castShadow: o.castShadow, receiveShadow: o.receiveShadow, parts: [] }));
      bucket.parts.push({ mesh: o, start, count });
    };
    if (Array.isArray(o.material)) for (const g of o.geometry.groups) put(o.material[g.materialIndex ?? 0], g.start, g.count);
    else put(o.material, 0, sizeOf(o.geometry));
  }
  for (const bucket of buckets.values()) {
    const mesh = new THREE.Mesh(join(bucket.parts), bucket.material);
    mesh.castShadow = bucket.castShadow;
    mesh.receiveShadow = bucket.receiveShadow;
    mesh.raycast = NONE;
    mesh.userData.batched = true;
    house.add(mesh);
  }
}

/** One shape of many, each where its mesh stands. */
function join(parts: readonly Part[]): THREE.BufferGeometry {
  const corners = parts.reduce((n, p) => n + p.count, 0);
  const position = new Float32Array(corners * 3);
  const normal = new Float32Array(corners * 3);
  const uv = new Float32Array(corners * 2);
  const index = new Uint32Array(corners);
  const v = new THREE.Vector3();
  const turn = new THREE.Matrix3();
  let [made, at] = [0, 0];
  for (const { mesh, start, count } of parts) {
    const { attributes, index: order } = mesh.geometry;
    turn.getNormalMatrix(mesh.matrix);
    const placed = new Map<number, number>();
    for (let i = start; i < start + count; i++) {
      const from = order ? order.getX(i) : i;
      let to = placed.get(from);
      if (to === undefined) {
        placed.set(from, (to = made++));
        v.fromBufferAttribute(attributes.position, from).applyMatrix4(mesh.matrix).toArray(position, to * 3);
        v.fromBufferAttribute(attributes.normal, from).applyMatrix3(turn).normalize().toArray(normal, to * 3);
        if (attributes.uv) uv.set([attributes.uv.getX(from), attributes.uv.getY(from)], to * 2);
      }
      index[at++] = to;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(position.slice(0, made * 3), 3));
  g.setAttribute("normal", new THREE.BufferAttribute(normal.slice(0, made * 3), 3));
  g.setAttribute("uv", new THREE.BufferAttribute(uv.slice(0, made * 2), 2));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  return g;
}

/** Puts a box's faces of the same material next to each other, so each material is drawn once and not once a face. */
function gatherFaces(mesh: THREE.Mesh) {
  const materials = mesh.material as THREE.Material[];
  const { geometry } = mesh;
  const runs = new Map<THREE.Material, THREE.BufferGeometry["groups"]>();
  for (const g of geometry.groups) {
    const m = materials[g.materialIndex ?? 0];
    runs.set(m, [...(runs.get(m) ?? []), g]);
  }
  if (runs.size === geometry.groups.length) return;
  const order: number[] = [];
  const groups: THREE.BufferGeometry["groups"] = [];
  for (const run of runs.values()) {
    const start = order.length;
    for (const g of run) for (let i = g.start; i < g.start + g.count; i++) order.push(geometry.index ? geometry.index.getX(i) : i);
    groups.push({ start, count: order.length - start, materialIndex: run[0].materialIndex });
  }
  geometry.setIndex(order);
  geometry.groups = groups;
}
