import { GARAGE_DOOR, GARAGE_WALLS } from "@/domain/exterior/catalog";
import { groundRect, groundsOf } from "@/domain/exterior/grounds";
import { SIDE_NORMAL } from "@/domain/geometry/outline";
import type { DetachedGarage, Level } from "@/domain/plan/types";
import type { Box } from "./houseModel";
import type { RoofPiece } from "./roofModel";

/**
 * Detached garages as plain 3D data: walls, a door like the one an attached
 * garage has, and a small roof. World metres, z up. No WebGL here.
 */

export interface GroundsGeometry {
  /** Every piece carries its garage's `groundId`. */
  boxes: Box[];
  roofs: RoofPiece[];
}

/** Wall left either side of the door. */
const PIER = 0.3;
/** How far the door stands back in its opening. */
const RECESS = 0.12;
const EAVES = 0.25;
const FASCIA = 0.15;
const PITCH = Math.tan((32 * Math.PI) / 180);
const FLAT_ROOF = 0.22;
const SECTIONS = 4;

/** The width of a garage's door: for two cars where there's room for it. */
export const garageDoorWidth = (width: number) => (width >= GARAGE_DOOR.double + 2 * PIER - 1e-6 ? GARAGE_DOOR.double : GARAGE_DOOR.single);

export function groundsGeometry(level: Level): GroundsGeometry {
  const out: GroundsGeometry = { boxes: [], roofs: [] };
  for (const g of groundsOf(level)) if (g.kind === "garage") garage(g, out);
  return out;
}

function garage(g: DetachedGarage, out: GroundsGeometry) {
  const front = SIDE_NORMAL[g.facing];
  const along = { x: -front.y || 0, y: front.x || 0 };
  const angle = Math.atan2(along.y, along.x);
  const finish = g.finish ? { finish: { exterior: g.finish } } : {};
  /** `u0`–`u1` across the front from the middle, `v0`–`v1` out toward the front, `z0`–`z1` up. */
  const box = (kind: Box["kind"], u0: number, u1: number, v0: number, v1: number, z0: number, z1: number, extra: Partial<Box> = {}) => {
    const [u, v] = [(u0 + u1) / 2, (v0 + v1) / 2];
    out.boxes.push({ kind, center: { x: g.position.x + along.x * u + front.x * v, y: g.position.y + along.y * u + front.y * v }, length: u1 - u0, depth: v1 - v0, z0, height: z1 - z0, angle, groundId: g.id, ...extra });
  };
  const [w, d] = [g.width / 2, g.depth / 2];
  const half = garageDoorWidth(g.width) / 2;
  const face = d - RECESS;
  box("cladding", -w, w, -d, face - 0.03, 0, GARAGE_WALLS, finish);
  box("cladding", -w, -half, face - 0.03, d, 0, GARAGE_WALLS, finish);
  box("cladding", half, w, face - 0.03, d, 0, GARAGE_WALLS, finish);
  box("cladding", -half, half, face - 0.03, d, GARAGE_DOOR.height, GARAGE_WALLS, finish);
  // The door, shut: sections standing proud of the shadow between them.
  box("seam", -half, half, face - 0.03, face, 0, GARAGE_DOOR.height);
  const section = GARAGE_DOOR.height / SECTIONS;
  for (let k = 0; k < SECTIONS; k++) box("garage", -half + 0.02, half - 0.02, face, face + 0.02, k * section + 0.015, (k + 1) * section - 0.015);
  box("trim", -half - 0.06, -half, d - 0.02, d + 0.02, 0, GARAGE_DOOR.height + 0.06);
  box("trim", half, half + 0.06, d - 0.02, d + 0.02, 0, GARAGE_DOOR.height + 0.06);
  box("trim", -half, half, d - 0.02, d + 0.02, GARAGE_DOOR.height, GARAGE_DOOR.height + 0.06);

  if (g.roof === "flat") {
    box("roof", -w - 0.12, w + 0.12, -d - 0.12, d + 0.12, GARAGE_WALLS, GARAGE_WALLS + FLAT_ROOF, { form: "flat" });
    return;
  }
  const acrossX = along.x !== 0;
  // A gable faces out over the door, so only the two long sides have eaves.
  const eaves = g.roof === "hipped" ? { minX: true, maxX: true, minY: true, maxY: true } : { minX: acrossX, maxX: acrossX, minY: !acrossX, maxY: !acrossX };
  const r = groundRect(g);
  const over = (has: boolean) => (has ? EAVES : 0);
  out.roofs.push({
    rect: { minX: r.minX - over(eaves.minX), maxX: r.maxX + over(eaves.maxX), minY: r.minY - over(eaves.minY), maxY: r.maxY + over(eaves.maxY) },
    z0: GARAGE_WALLS,
    skirt: FASCIA,
    slope: PITCH,
    eaves,
    ...(g.roof === "gabled" ? { gable: true } : {}),
    form: g.roof,
    groundId: g.id,
    ...finish,
  });
}
