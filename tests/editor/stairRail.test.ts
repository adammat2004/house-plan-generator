import * as THREE from "three";
import { expect, it } from "vitest";
import { DEFAULT_APPEARANCE } from "@/domain/project/schema";
import type { Box, HouseModel } from "@/editor/rendering/three/houseModel";
import { buildHouse, TextureCache } from "@/editor/rendering/three/sceneBuilder";

const rail = (kind: Box["kind"], length: number): Box => ({ kind, center: { x: 0, y: 0 }, z0: 2.7, length, depth: 0.05, height: 0.9, angle: 0 });

it("draws a stairwell's rail with uprights, and each bar of a balcony as the one bar it is", () => {
  const model: HouseModel = { boxes: [rail("stair_rail", 3), rail("balustrade", 0.014)], floors: [], outside: null, outline: [], slabs: [], wallHeight: 2.4, labels: [], site: null, paving: [], top: 2.4 } as unknown as HouseModel;
  const group = new THREE.Group();
  buildHouse(group, model, { appearance: DEFAULT_APPEARANCE, ground: "lawn", landscape: false, labels: false }, new TextureCache());
  const vertices: number[] = [];
  group.traverse((o) => void (o instanceof THREE.Mesh && vertices.push(o.geometry.attributes.position.count)));
  expect(Math.max(...vertices)).toBeGreaterThan(24 * 20);
  expect(Math.min(...vertices)).toBe(24);
});
