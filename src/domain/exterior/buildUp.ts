import type { Wall, WallFinish } from "../plan/types";

/**
 * What a wall is made of, layer by layer, outside to inside. Derived from
 * the wall's role, thickness and finish, never stored: the structural core
 * takes up whatever thickness the facing, insulation and lining leave.
 *
 * This is the hook for building information later. Wiring and pipe runs
 * need to know which layer they run in (the service zone behind the
 * lining), and quantities and costs need each layer's area. When a wall
 * type has to be chosen rather than derived, it becomes an optional
 * `buildUp` on the wall, and this stays the default.
 */

export type LayerRole = "facing" | "cavity" | "insulation" | "structure" | "service" | "lining";

export interface WallLayer {
  role: LayerRole;
  /** What it is, in plain words. */
  material: string;
  /** m. */
  thickness: number;
}

const FACING: Record<WallFinish, { material: string; thickness: number; cavity: boolean }> = {
  white_render: { material: "Render", thickness: 0.02, cavity: false },
  dark_render: { material: "Render", thickness: 0.02, cavity: false },
  brick: { material: "Facing brick", thickness: 0.1, cavity: true },
  painted_brick: { material: "Painted brick", thickness: 0.1, cavity: true },
  timber: { material: "Timber cladding on battens", thickness: 0.045, cavity: true },
  stone: { material: "Natural stone", thickness: 0.1, cavity: true },
  weatherboard: { material: "Painted weatherboard on battens", thickness: 0.045, cavity: true },
  limestone: { material: "Limestone blocks", thickness: 0.1, cavity: true },
  charred_timber: { material: "Charred timber on battens", thickness: 0.045, cavity: true },
  metal: { material: "Standing-seam metal on battens", thickness: 0.045, cavity: true },
  concrete: { material: "Fair-faced concrete", thickness: 0.1, cavity: true },
  half_timbered: { material: "Render between oak timbers", thickness: 0.06, cavity: true },
  plaster_posts: { material: "Lime plaster between posts", thickness: 0.045, cavity: true },
  logs: { material: "Log siding", thickness: 0.1, cavity: true },
};

const round = (v: number) => Math.round(v * 1000) / 1000;

/** The layers of a wall, outside first, adding up to its thickness. `finish` is the wall's own, else the house's. */
export function wallLayers(wall: Pick<Wall, "role" | "thickness" | "finish">, houseFinish: WallFinish = "white_render"): WallLayer[] {
  const lining: WallLayer = { role: "lining", material: "Plaster", thickness: 0.015 };
  if (wall.role === "internal") {
    const core = Math.max(wall.thickness - 2 * lining.thickness, 0.01);
    return [lining, { role: "structure", material: wall.thickness >= 0.15 ? "Blockwork" : "Stud partition", thickness: round(core) }, lining];
  }
  const facing = FACING[wall.finish ?? houseFinish];
  const service: WallLayer = { role: "service", material: "Service void", thickness: 0.025 };
  const outer: WallLayer[] = [{ role: "facing", material: facing.material, thickness: facing.thickness }];
  if (facing.cavity) outer.push({ role: "cavity", material: "Ventilated cavity", thickness: 0.05 });
  const insulation: WallLayer = { role: "insulation", material: "Insulation", thickness: 0.1 };
  const fixed = [...outer, insulation, service, lining].reduce((sum, l) => sum + l.thickness, 0);
  // A thin wall keeps its facing and lining and gives up insulation before structure.
  const spare = wall.thickness - fixed;
  const structure = Math.max(spare, 0.1);
  const insulated = { ...insulation, thickness: round(Math.max(insulation.thickness + Math.min(spare - structure, 0), 0)) };
  const core: WallLayer = { role: "structure", material: "Blockwork", thickness: round(structure) };
  const layers = [...outer, ...(insulated.thickness > 0 ? [insulated] : []), core, service, lining];
  // Rounding: the core takes the last millimetre so the layers add up exactly.
  const total = layers.reduce((sum, l) => sum + l.thickness, 0);
  core.thickness = round(core.thickness + wall.thickness - total);
  return layers;
}
