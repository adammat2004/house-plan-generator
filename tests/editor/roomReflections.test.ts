import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { designById, pictureFor } from "@/domain/furniture/designs";
import { behind, paneOf } from "@/editor/rendering/three/mirrors";
import { roomReflecting } from "@/editor/rendering/three/roomReflections";
import { wallSkin } from "@/editor/rendering/three/interiorScene";
import type { WallFace } from "@/editor/rendering/three/interiorModel";

const pane = () => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.8, 1, 0.01));
  mesh.position.set(2, 1.5, -3);
  return mesh;
};

describe("mirrors", () => {
  it("finds which way a pane of glass faces: into the room", () => {
    const front = paneOf(pane(), new THREE.Vector3(2, 1.2, 0))!;
    expect(front.normal.z).toBeCloseTo(1);
    expect(front.at.z).toBeCloseTo(-2.995);
    expect(paneOf(pane(), new THREE.Vector3(2, 1.2, -6))!.normal.z).toBeCloseTo(-1);
    expect(paneOf(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1)), new THREE.Vector3(0, 0, 5))).toBeNull();
  });

  it("looks out from behind the glass, past the wall it hangs on", () => {
    const eye = new THREE.PerspectiveCamera(60, 1.5, 0.1, 100);
    eye.position.set(1, 1.5, 0);
    eye.lookAt(2, 1.5, -3);
    eye.updateMatrixWorld();
    const out = new THREE.PerspectiveCamera();
    behind(out, eye, new THREE.Vector3(2, 1.5, -3), new THREE.Vector3(0, 0, 1));
    expect(out.position.toArray().map((v) => +v.toFixed(6))).toEqual([1, 1.5, -6]);
    const depth = (z: number) => new THREE.Vector3(1.8, 1.5, z).applyMatrix4(out.matrixWorldInverse).applyMatrix4(out.projectionMatrix).z;
    // Before the near plane behind the glass; within it just in front.
    expect(depth(-3.1)).toBeLessThan(-1);
    expect(depth(-2.9)).toBeGreaterThan(-1);
    expect(depth(-2.9)).toBeLessThan(1);
  });
});

describe("walls in one piece", () => {
  const wall: WallFace = { horizontal: true, line: 2, into: { x: 0, y: -1 }, from: 0, to: 4, z0: 0, z1: 2.4, holes: [{ from: 1, to: 2, z0: 0.9, z1: 2.1 }, { from: 3, to: 3.8, z0: 0, z1: 2 }] };

  it("covers all of the wall but its door and window, just in front of it and facing the room", () => {
    const g = wallSkin(wall)!;
    const p = g.attributes.position;
    const index = g.index!;
    const at = (i: number) => new THREE.Vector3().fromBufferAttribute(p, index.getX(i));
    let area = 0;
    for (let i = 0; i < index.count; i += 3) {
      const face = at(i + 1).sub(at(i)).cross(at(i + 2).sub(at(i)));
      area += face.length() / 2;
      expect(face.z).toBeGreaterThan(0);
    }
    expect(area).toBeCloseTo(4 * 2.4 - 1.2 - 1.6);
    expect(-p.getZ(0)).toBeLessThan(2);
  });
});

describe("reflections of the room", () => {
  it("still finds its place in three.js's own shader", () => {
    const source = THREE.ShaderChunk.envmap_physical_pars_fragment;
    // Patched when the module loads, and only the once.
    expect(source).toContain("roomFill");
    expect(roomReflecting(source)).toBe(source);
    expect(roomReflecting("nothing like it")).toBe("nothing like it");
  });
});

describe("pictures", () => {
  it("vary from room to room in one style, and stay put", () => {
    const shown = ["modern", "cosy", "traditional"].map((style) => new Set(Array.from({ length: 20 }, (_, i) => pictureFor(`plan-room${i}-d5`, style as "modern")!.id)));
    for (const set of shown) expect(set.size).toBeGreaterThan(1);
    for (const id of shown[0]) expect(designById(id)!.styles).toContain("modern");
    expect(pictureFor("a", "cosy")).toBe(pictureFor("a", "cosy"));
  });
});
