import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { worldUVs } from "@/editor/rendering/three/materialTextures";

/** The UV of the vertex at a corner of a box face, by its position in the world. */
function uvAt(geometry: THREE.BufferGeometry, matrix: THREE.Matrix4, face: number, at: THREE.Vector3): [number, number] | null {
  const position = geometry.attributes.position;
  const uv = geometry.attributes.uv;
  for (let i = face * 4; i < face * 4 + 4; i++) {
    const p = new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(matrix);
    if (p.distanceTo(at) < 1e-6) return [uv.getX(i), uv.getY(i)];
  }
  return null;
}

describe("world-space wall UVs", () => {
  it("carry on from one piece of wall to the next, at true scale", () => {
    const size: [number, number] = [0.9, 0.6];
    // Two pieces of one wall along x, side by side: 2 m and 1 m long, 2.4 m tall, 0.3 m thick.
    const piece = (x0: number, length: number) => {
      const geometry = new THREE.BoxGeometry(length, 2.4, 0.3);
      const matrix = new THREE.Matrix4().makeTranslation(x0 + length / 2, 1.2, 0);
      worldUVs(geometry, matrix, size);
      return { geometry, matrix };
    };
    const a = piece(0, 2);
    const b = piece(2, 1);
    // The +z faces (index 4) meet at x = 2: the same UV either side of the join.
    const join = new THREE.Vector3(2, 0, 0.15);
    expect(uvAt(a.geometry, a.matrix, 4, join)).toEqual(uvAt(b.geometry, b.matrix, 4, join));
    const top = uvAt(b.geometry, b.matrix, 4, new THREE.Vector3(3, 2.4, 0.15))!;
    expect(top[0]).toBeCloseTo(3 / 0.9, 6);
    expect(top[1]).toBeCloseTo(2.4 / 0.6, 6);
  });

  it("keep courses level round a turned wall: v is height whichever way the face looks", () => {
    const geometry = new THREE.BoxGeometry(4, 3, 0.3);
    const matrix = new THREE.Matrix4().compose(new THREE.Vector3(5, 1.5, -2), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2), new THREE.Vector3(1, 1, 1));
    worldUVs(geometry, matrix, [1, 1]);
    const position = geometry.attributes.position;
    const uv = geometry.attributes.uv;
    for (const face of [0, 1, 4, 5]) {
      for (let i = face * 4; i < face * 4 + 4; i++) {
        const p = new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(matrix);
        expect(uv.getY(i)).toBeCloseTo(p.y, 6);
      }
    }
  });
});
