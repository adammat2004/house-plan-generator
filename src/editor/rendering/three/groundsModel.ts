import { GARAGE_DOOR, GARAGE_WALLS, GARDEN_ROOM_WALLS, SHELTER_HEIGHT } from "@/domain/exterior/catalog";
import { groundRect, groundsOf } from "@/domain/exterior/grounds";
import { SIDE_NORMAL } from "@/domain/geometry/outline";
import type { DetachedGarage, Ground, Level, Outbuilding } from "@/domain/plan/types";
import type { Box } from "./houseModel";
import type { RoofPiece } from "./roofModel";

/**
 * The garden's buildings as plain 3D data: detached garages, garden rooms,
 * carports and pergolas, each with its walls or posts and a small roof. World metres, z up. No WebGL here.
 */

export interface GroundsGeometry {
  /** Every piece carries its building's `groundId`. */
  boxes: Box[];
  roofs: RoofPiece[];
}

type GardenRoom = Extract<Ground, { kind: "garden_room" }>;
type Carport = Extract<Ground, { kind: "carport" }>;
type Pergola = Extract<Ground, { kind: "pergola" }>;

/** Wall left either side of the door. */
const PIER = 0.3;
/** How far the door stands back in its opening. */
const RECESS = 0.12;
const EAVES = 0.25;
const FASCIA = 0.15;
const PITCH = Math.tan((32 * Math.PI) / 180);
const LOW_PITCH = Math.tan((24 * Math.PI) / 180);
const FLAT_ROOF = 0.22;
const SECTIONS = 4;

/** The width of a garage's door: for two cars where there's room for it. */
export const garageDoorWidth = (width: number) => (width >= GARAGE_DOOR.double + 2 * PIER - 1e-6 ? GARAGE_DOOR.double : GARAGE_DOOR.single);

export function groundsGeometry(level: Level): GroundsGeometry {
  const out: GroundsGeometry = { boxes: [], roofs: [] };
  for (const g of groundsOf(level)) {
    if (g.kind === "garage") garage(g, out);
    else if (g.kind === "garden_room") gardenRoom(g, out);
    else if (g.kind === "carport") carport(g, out);
    else if (g.kind === "pergola") pergola(g, out);
  }
  return out;
}

/** Adds boxes in one's own frame: `u0`–`u1` across the front from the middle, `v0`–`v1` out toward the front, `z0`–`z1` up. */
function builder(g: Ground, out: GroundsGeometry) {
  const front = SIDE_NORMAL[g.facing];
  const along = { x: -front.y || 0, y: front.x || 0 };
  const angle = Math.atan2(along.y, along.x);
  return (kind: Box["kind"], u0: number, u1: number, v0: number, v1: number, z0: number, z1: number, extra: Partial<Box> = {}) => {
    const [u, v] = [(u0 + u1) / 2, (v0 + v1) / 2];
    out.boxes.push({ kind, center: { x: g.position.x + along.x * u + front.x * v, y: g.position.y + along.y * u + front.y * v }, length: u1 - u0, depth: v1 - v0, z0, height: z1 - z0, angle, groundId: g.id, ...extra });
  };
}

/** Its roof, standing on walls or beams `z` up. */
function roofOver(g: Outbuilding | Carport, z: number, out: GroundsGeometry) {
  const finish = "finish" in g && g.finish ? { finish: { exterior: g.finish } } : {};
  const [w, d] = [g.width / 2, g.depth / 2];
  if (g.roof === "flat") {
    builder(g, out)("roof", -w - 0.12, w + 0.12, -d - 0.12, d + 0.12, z, z + FLAT_ROOF, { form: "flat" });
    return;
  }
  const acrossX = SIDE_NORMAL[g.facing].x === 0;
  // A gable faces out over the door, so only the two long sides have eaves.
  const eaves = g.roof === "hipped" ? { minX: true, maxX: true, minY: true, maxY: true } : { minX: acrossX, maxX: acrossX, minY: !acrossX, maxY: !acrossX };
  const r = groundRect(g);
  const over = (has: boolean) => (has ? EAVES : 0);
  out.roofs.push({
    rect: { minX: r.minX - over(eaves.minX), maxX: r.maxX + over(eaves.maxX), minY: r.minY - over(eaves.minY), maxY: r.maxY + over(eaves.maxY) },
    z0: z,
    skirt: FASCIA,
    slope: g.kind === "garage" ? PITCH : LOW_PITCH,
    eaves,
    ...(g.roof === "gabled" ? { gable: true } : {}),
    form: g.roof,
    groundId: g.id,
    ...finish,
  });
}

const WALL = 0.16;

/** Glass between slim frames across a front: sliding panels about 1.1 m wide, from the floor up. */
function glazing(box: ReturnType<typeof builder>, u0: number, u1: number, v: number, z1: number) {
  const panels = Math.max(1, Math.round((u1 - u0) / 1.1));
  box("glass", u0, u1, v - 0.01, v + 0.01, 0.06, z1);
  box("trim", u0, u1, v - 0.04, v + 0.04, 0, 0.06);
  box("trim", u0, u1, v - 0.04, v + 0.04, z1 - 0.06, z1);
  for (let i = 0; i <= panels; i++) {
    const u = u0 + ((u1 - u0) * i) / panels;
    const [a, b] = [Math.max(u0, u - 0.03), Math.min(u1, u + 0.03)];
    box("trim", a, b, v - 0.04, v + 0.04, 0.06, z1 - 0.06);
  }
}

function gardenRoom(g: GardenRoom, out: GroundsGeometry) {
  const box = builder(g, out);
  const finish = g.finish ? { finish: { exterior: g.finish } } : {};
  const [w, d] = [g.width / 2, g.depth / 2];
  const H = GARDEN_ROOM_WALLS;
  const style = g.style ?? "studio";
  if (style === "greenhouse") {
    const [sill, eave] = [0.45, 1.75];
    for (const [u0, u1, v0, v1] of [[-w, w, -d, -d + 0.12], [-w, -0.45, d - 0.12, d], [0.45, w, d - 0.12, d], [-w, -w + 0.12, -d + 0.12, d - 0.12], [w - 0.12, w, -d + 0.12, d - 0.12]]) box("cladding", u0, u1, v0, v1, 0, sill, { finish: { exterior: "brick" } });
    const bars = (from: number, to: number) => Array.from({ length: Math.max(1, Math.round((to - from) / 0.6)) + 1 }, (_, i, all = Math.max(1, Math.round((to - from) / 0.6))) => from + ((to - from) * i) / all);
    // The ridge runs across the front; its two slopes meet over the middle.
    const rise = Math.min(1.1, d * 0.75);
    const slope = Math.atan2(rise, d);
    const long = Math.hypot(rise, d);
    for (const s of [-1, 1]) {
      box("pane", -w + 0.05, w - 0.05, s * (d - 0.06) - 0.004, s * (d - 0.06) + 0.004, s > 0 ? 0.05 : sill, eave);
      box("trim", -w, w, s * (d - 0.06) - 0.03, s * (d - 0.06) + 0.03, eave, eave + 0.05);
      const sloped = (kind: Box["kind"], u0: number, u1: number, thick: number) => box(kind, u0, u1, (s * d) / 2 - long / 2, (s * d) / 2 + long / 2, eave + rise / 2 + 0.03 - thick / 2, eave + rise / 2 + 0.03 + thick / 2, { tilt: s * slope });
      sloped("pane", -w, w, 0.008);
      for (const u of bars(-w + 0.02, w - 0.02)) {
        sloped("trim", u - 0.018, u + 0.018, 0.035);
        if (s < 0 || Math.abs(u) > 0.42) box("trim", u - 0.018, u + 0.018, s * (d - 0.06) - 0.02, s * (d - 0.06) + 0.02, sill, eave);
      }
      const side = s * (w - 0.06);
      box("pane", side - 0.004, side + 0.004, -d + 0.06, d - 0.06, sill, eave);
      for (const v of bars(-d + 0.06, d - 0.06)) {
        const top = eave + rise * (1 - Math.abs(v) / d);
        box("trim", side - 0.02, side + 0.02, v - 0.018, v + 0.018, sill, top);
      }
      // The glass of its gable, in strips under the slope.
      for (let i = 0; i < 6; i++) {
        const [a, b] = [(d * i) / 6, (d * (i + 1)) / 6];
        for (const t of [-1, 1]) box("pane", side - 0.004, side + 0.004, Math.min(t * a, t * b), Math.max(t * a, t * b), eave, eave + rise * (1 - (a + b) / 2 / d));
      }
    }
    box("trim", -w, w, -0.03, 0.03, eave + rise, eave + rise + 0.07);
    for (const u of [-0.44, 0.44]) box("trim", u - 0.025, u + 0.025, d - 0.09, d - 0.03, 0, eave);
    return;
  }
  // A pool house keeps its front third open, as a shaded place to sit.
  const face = style === "pool_house" ? d - Math.min(2.2, g.depth * 0.42) : d;
  box("deck", -w, w, -d, d, 0, 0.05);
  box("cladding", -w, w, -d, -d + WALL, 0, H, finish);
  for (const s of [-1, 1]) box("cladding", Math.min(s * w, s * (w - WALL)), Math.max(s * w, s * (w - WALL)), -d + WALL, face, 0, H, finish);
  if (style === "summer_house") {
    const [door, sill] = [Math.min(0.8, w - 0.5), 0.95];
    const inner = w - WALL;
    glazing(box, -door, door, face - 0.08, 2.1);
    box("cladding", -door, door, face - WALL, face, 2.1, H, finish);
    for (const s of [-1, 1]) {
      const span = (kind: Box["kind"], a: number, b: number, v0: number, v1: number, z0: number, z1: number, extra: Partial<Box> = {}) => box(kind, Math.min(s * a, s * b), Math.max(s * a, s * b), v0, v1, z0, z1, extra);
      const [a, b] = [door + 0.3, inner - 0.25];
      if (b - a < 0.5) {
        span("cladding", door, inner, face - WALL, face, 0, H, finish);
        continue;
      }
      span("cladding", door, a, face - WALL, face, 0, H, finish);
      span("cladding", b, inner, face - WALL, face, 0, H, finish);
      span("cladding", a, b, face - WALL, face, 0, sill, finish);
      span("cladding", a, b, face - WALL, face, 2.1, H, finish);
      span("glass", a, b, face - 0.09, face - 0.07, sill, 2.1);
      for (const z of [sill, 1.5, 2.05]) span("trim", a, b, face - 0.11, face - 0.04, z, z + 0.05);
      for (const u of [a, (a + b) / 2 - 0.025, b - 0.05]) span("trim", u, u + 0.05, face - 0.11, face - 0.04, sill, 2.1);
    }
  } else {
    glazing(box, -w + WALL, w - WALL, face - 0.08, 2.25);
    box("cladding", -w + WALL, w - WALL, face - WALL, face, 2.25, H, finish);
  }
  if (style === "pool_house") {
    const n = Math.max(1, Math.round(g.width / 3));
    for (let i = 0; i <= n; i++) {
      const u = -w + 0.12 + ((g.width - 0.24) * i) / n;
      box("trim", u - 0.09, u + 0.09, d - 0.21, d - 0.03, 0.05, H - 0.2);
    }
    box("trim", -w, w, d - 0.22, d - 0.02, H - 0.2, H);
    for (const s of [-1, 1]) box("trim", Math.min(s * w, s * (w - 0.16)), Math.max(s * w, s * (w - 0.16)), face, d - 0.22, H - 0.2, H);
  }
  roofOver(g, H, out);
}

const METAL = { tone: "steel", colour: "#2b2e30", roughness: 0.5 } as const;

function carport(g: Carport, out: GroundsGeometry) {
  const box = builder(g, out);
  const [w, d] = [g.width / 2, g.depth / 2];
  const metal = g.style === "metal";
  const [kind, look]: [Box["kind"], Partial<Box>] = metal ? ["furniture", METAL] : ["timber", {}];
  const [post, H] = [metal ? 0.1 : 0.16, 2.35];
  const rows = Math.max(1, Math.round(g.depth / 3));
  for (const s of [-1, 1]) {
    const u = s * (w - 0.2);
    for (let i = 0; i <= rows; i++) {
      const v = -d + 0.2 + ((g.depth - 0.4) * i) / rows;
      box(kind, u - post / 2, u + post / 2, v - post / 2, v + post / 2, 0, H - 0.18, look);
    }
    box(kind, u - post / 2, u + post / 2, -d, d, H - 0.18, H, look);
  }
  for (const v of [-d + 0.06, d - 0.06]) box(kind, -w, w, v - 0.05, v + 0.05, H - 0.16, H, look);
  roofOver(g, H, out);
}

function pergola(g: Pergola, out: GroundsGeometry) {
  const box = builder(g, out);
  const [w, d] = [g.width / 2, g.depth / 2];
  const style = g.style ?? "timber";
  const [kind, look]: [Box["kind"], Partial<Box>] = style === "timber" ? ["timber", {}] : ["furniture", style === "white" ? { tone: "white", colour: "#f1eee7", roughness: 0.7 } : METAL];
  const H = SHELTER_HEIGHT;
  const post = 0.14;
  const over = 0.3;
  const across = Math.max(1, Math.round(g.width / 3.4));
  for (const v of [-d + 0.12, d - 0.12]) {
    for (let i = 0; i <= across; i++) {
      const u = -w + 0.12 + ((g.width - 0.24) * i) / across;
      box(kind, u - post / 2, u + post / 2, v - post / 2, v + post / 2, 0, H - 0.3, look);
    }
    box(kind, style === "black" ? -w : -w - over / 2, style === "black" ? w : w + over / 2, v - 0.06, v + 0.06, H - 0.3, H - 0.12, look);
  }
  // Rafters across the top, close together and turned like louvres on a metal one.
  const louvred = style === "black";
  const gap = louvred ? 0.2 : 0.45;
  const n = Math.max(2, Math.round((g.width - 0.1) / gap));
  if (louvred) for (const u of [-w + 0.05, w - 0.05]) box(kind, u - 0.05, u + 0.05, -d + 0.06, d - 0.06, H - 0.3, H - 0.12, look);
  for (let i = 0; i <= n; i++) {
    const u = -w + 0.05 + ((g.width - 0.1) * i) / n;
    const half = louvred ? 0.07 : 0.025;
    box(kind, u - half, u + half, -d - (louvred ? -0.06 : over / 2), d + (louvred ? -0.06 : over / 2), louvred ? H - 0.2 : H - 0.14, louvred ? H - 0.18 : H, look);
  }
}

function garage(g: DetachedGarage, out: GroundsGeometry) {
  const finish = g.finish ? { finish: { exterior: g.finish } } : {};
  const box = builder(g, out);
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

  roofOver(g, GARAGE_WALLS, out);
}
