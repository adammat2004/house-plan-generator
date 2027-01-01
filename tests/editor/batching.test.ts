import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { DEFAULT_APPEARANCE } from "@/domain/project/schema";
import { batch, PICK_LAYER } from "@/editor/rendering/three/batching";
import { buildBuildingModel } from "@/editor/rendering/three/buildingModel";
import { skipFarLamps } from "@/editor/rendering/three/lampReach";
import { syncTrees } from "@/editor/rendering/three/planting";
import { buildHouse, TextureCache } from "@/editor/rendering/three/sceneBuilder";
import { apply } from "../helpers";
import { buildSamplePlan } from "../fixtures/samplePlan";

function house() {
  const group = new THREE.Group();
  const plan = apply(buildSamplePlan(), { type: "addFurniture", item: { id: "t", kind: "dining_set_6", position: { x: 4, y: 5 }, rotation: 0, width: 1.6, depth: 0.9, height: 0.75 } });
  const model = buildBuildingModel(plan, { roof: true, cutaway: false, dimensions: false, landscape: false, furniture: true });
  buildHouse(group, model, { appearance: DEFAULT_APPEARANCE, ground: "lawn", landscape: false, labels: false }, new TextureCache());
  return group;
}
const meshes = (g: THREE.Group) => g.children.filter((o): o is THREE.Mesh => o instanceof THREE.Mesh);
/** Every triangle a camera would see, by where it is, which way it faces and what it's made of. */
function seen(g: THREE.Group) {
  const out: string[] = [];
  const p = new THREE.Vector3();
  const round = (v: THREE.Vector3) => v.toArray().map((n) => (Math.round(n * 1000) / 1000 + 0).toFixed(3)).join();
  for (const m of meshes(g)) {
    if (!m.layers.isEnabled(0)) continue;
    m.updateMatrix();
    const turn = new THREE.Matrix3().getNormalMatrix(m.matrix);
    const { attributes: a, index } = m.geometry;
    const size = index?.count ?? a.position.count;
    const runs = Array.isArray(m.material) ? m.geometry.groups.map((r) => [(m.material as THREE.Material[])[r.materialIndex!], r.start, r.count] as const) : [[m.material, 0, size] as const];
    for (const [material, start, count] of runs)
      for (let i = start; i < start + count; i += 3)
        out.push([material.uuid, m.castShadow, ...[0, 1, 2].map((k) => { const v = index ? index.getX(i + k) : i + k; return `${round(p.fromBufferAttribute(a.position, v).applyMatrix4(m.matrix))}/${round(p.fromBufferAttribute(a.normal, v).applyMatrix3(turn).normalize())}`; })].join("|"));
  }
  return out.sort();
}

describe("drawing a house in few goes", () => {
  it("draws the same faces in the same materials, in far fewer goes", () => {
    const g = house();
    const draws = () => meshes(g).filter((m) => m.layers.isEnabled(0)).reduce((n, m) => n + (Array.isArray(m.material) ? m.geometry.groups.length : 1), 0);
    const [before, were] = [seen(g), draws()];
    batch(g);
    expect(seen(g)).toEqual(before);
    expect(draws()).toBeLessThan(were / 4);
    // And again, as when a piece of furniture is let go.
    batch(g);
    expect(seen(g)).toEqual(before);
  });

  it("still has every wall to click on", () => {
    const g = house();
    const walls = meshes(g).filter((m) => m.userData.outsideWallId);
    batch(g);
    g.updateMatrixWorld(true);
    const ray = new THREE.Raycaster(new THREE.Vector3(walls[0].position.x, 30, walls[0].position.z), new THREE.Vector3(0, -1, 0));
    ray.layers.enable(PICK_LAYER);
    const hits = ray.intersectObject(g, true).map((h) => h.object);
    expect(hits.some((o) => o.userData.outsideWallId)).toBe(true);
    expect(hits.some((o) => o.userData.batched)).toBe(false);
  });

  it("draws a loosened piece of furniture by itself", () => {
    const g = house();
    const id = meshes(g).find((m) => m.userData.furnitureId)!.userData.furnitureId as string;
    const own = meshes(g).filter((m) => m.userData.furnitureId === id);
    batch(g);
    expect(own.every((m) => !m.layers.isEnabled(0))).toBe(true);
    const before = seen(g);
    batch(g, new Set([id]));
    expect(own.every((m) => m.layers.isEnabled(0))).toBe(true);
    expect(seen(g)).toEqual(before);
  });
});

it("stops drawing a tree that's hidden", () => {
  const trees = [0, 1, 2].map((x) => Object.assign(new THREE.Group(), { visible: x !== 1 }));
  trees.forEach((t, x) => t.position.set(x, 0, 0));
  const stand = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 3);
  stand.userData.stand = trees;
  syncTrees(new THREE.Group().add(stand));
  expect(stand.count).toBe(2);
  const m = new THREE.Matrix4();
  stand.getMatrixAt(1, m);
  expect(new THREE.Vector3().setFromMatrixPosition(m).x).toBe(2);
});

it("leaves out lamps beyond their reach in this version of three.js", () => {
  // Importing it has put it in place; a new version of three.js that words this differently would quietly lose it.
  expect(THREE.ShaderChunk.lights_fragment_begin.match(/if \( directLight\.visible \) RE_Direct/g)).toHaveLength(1);
  expect(skipFarLamps(THREE.ShaderChunk.lights_fragment_begin)).toBe(THREE.ShaderChunk.lights_fragment_begin);
});
