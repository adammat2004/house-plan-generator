import * as THREE from "three";
import { expect, it } from "vitest";
import { lightGarden, sealWalls } from "@/editor/rendering/three/interiorLook";

const block = (x: number, material: THREE.Material) => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material);
  mesh.position.set(x, 0.5, -5);
  return mesh;
};
const OUTSIDE = { minX: 0, minY: 0, maxX: 10, maxY: 10 };

it("lights the garden by the whole sky while inside, leaves the rooms alone, and puts it back", () => {
  const [hedge, sofa, shared] = [1, 2, 3].map(() => new THREE.MeshStandardMaterial());
  const house = new THREE.Group().add(block(20, hedge), block(5, sofa), block(6, shared), block(21, shared));
  const scene = new THREE.Scene();
  scene.environment = new THREE.Texture();
  lightGarden(house, scene, OUTSIDE, 0.85);
  expect([hedge.envMap, hedge.envMapIntensity]).toEqual([scene.environment, 0.85]);
  expect(sofa.envMap).toBeNull();
  expect(shared.envMap).toBeNull();
  lightGarden(house, scene, OUTSIDE, null);
  expect([hedge.envMap, hedge.envMapIntensity]).toEqual([null, 1]);
});

it("has only the walls cast shadows from both faces, and only while inside", () => {
  const [wall, chair] = [block(1, new THREE.MeshStandardMaterial()), block(5, new THREE.MeshStandardMaterial())];
  wall.userData.shell = true;
  const house = new THREE.Group().add(wall, chair);
  const sides = () => [wall, chair].map((m) => (m.material as THREE.Material).shadowSide);
  sealWalls(house, true);
  expect(sides()).toEqual([THREE.DoubleSide, null]);
  sealWalls(house, false);
  expect(sides()).toEqual([null, null]);
});
