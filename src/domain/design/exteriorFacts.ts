import { BALUSTRADES, ELEMENT_KINDS, ELEMENT_ROOFS, EXTERIOR_FINISHES, GARAGE_ROOFS, GROUND_KINDS, GROUND_SURFACES, inRoof, PORCH_STYLES, ROOF_FINISHES, SECTION_ROOF_FORMS, sectionRoofFinish, takesWallColour, WALL_COLOURS, WINDOW_STYLES, type GroundStyle } from "../exterior/catalog";
import { extensionParts, storeysOf, houseOutline, openWingsOf } from "../exterior/extensions";
import { groundsOf, groundStyle, groundSurface, sideOfGround } from "../exterior/grounds";
import { ridgeAlongX, ridgeAxis } from "../exterior/facing";
import { analyzeEnvelope, type EnvelopeSide } from "../geometry/envelope";
import { OPPOSITE_SIDE } from "../geometry/outline";
import type { PlanDocument, SectionRoof } from "../plan/types";
import type { Appearance } from "../project/schema";

/**
 * The exterior model (ADR 0020) as plain facts for a photo prompt: which
 * sides and floors are faced differently from the rest, the windows' style
 * and shutters, the porches, chimneys, dormers and balconies, and what
 * stands in the garden. Sides are named for
 * the house (front, rear, left and right as seen from the front), never by
 * compass or coordinates.
 */

export const HOUSE_SIDES = ["front", "rear", "left", "right"] as const;
export type HouseSide = (typeof HOUSE_SIDES)[number];
type Finish = (typeof EXTERIOR_FINISHES)[number];
type Colour = (typeof WALL_COLOURS)[number];

export interface Facing {
  finish: Finish;
  colour?: Colour;
}

export interface FacingAccent extends Facing {
  where: HouseSide;
  /** Only one floor of that side; absent means every floor. */
  floor?: "ground" | "upper";
  /** Only some of that side (or floor of it). */
  part?: boolean;
}

/** A bay window or a garage door, by the side it's on. */
export interface FeatureFact {
  kind: "bay" | "garage";
  where: HouseSide;
  floor: "ground" | "upper";
}

export interface ElementFact {
  kind: (typeof ELEMENT_KINDS)[number];
  where: HouseSide;
  roof?: (typeof ELEMENT_ROOFS)[number];
  /** A chimney's facing; absent means brick. */
  finish?: Finish;
  balustrade?: (typeof BALUSTRADES)[number];
  /** A porch's, when not on plain posts. */
  style?: (typeof PORCH_STYLES)[number];
}

/** A patio, driveway, pool or anything else in the garden, by the side of the house it's on. */
export interface GardenFact {
  kind: (typeof GROUND_KINDS)[number];
  where: HouseSide;
  surface?: (typeof GROUND_SURFACES)[number];
  roof?: (typeof GARAGE_ROOFS)[number];
  /** Which sort, for what comes in several. */
  style?: GroundStyle;
}

export interface SectionFact {
  kind: "extension" | "wing";
  where: HouseSide;
  roof: (typeof SECTION_ROOF_FORMS)[number];
  covering: (typeof ROOF_FINISHES)[number];
  /** An extension's, when it has more than one. */
  storeys?: number;
}

export interface ExteriorFacts {
  /** The facing over most of the outside wall, by length: the house's look unless walls of their own outweigh it. */
  main: Facing;
  /** Sides or floors faced otherwise. */
  accents: FacingAccent[];
  /** The most common window style when it isn't the default casement. */
  windowStyle?: (typeof WINDOW_STYLES)[number];
  /** Bay windows and garage doors, one for each. */
  features: FeatureFact[];
  /** Some windows have shutters. */
  shutters: boolean;
  elements: ElementFact[];
  /** Extensions, and wings with a roof of their own. */
  sections: SectionFact[];
  garden: GardenFact[];
}

const LEFT_OF: Record<EnvelopeSide, EnvelopeSide> = { south: "west", north: "east", east: "south", west: "north" };

/** A wall's facing: its own finish (and colour where the finish takes one), else the house's. */
function facingOf(finish: Finish | undefined, colour: Colour | undefined, appearance: Appearance): Facing {
  if (finish) return { finish, ...(colour && takesWallColour(finish) ? { colour } : {}) };
  return { finish: appearance.exterior, ...(appearance.wallColour && takesWallColour(appearance.exterior) ? { colour: appearance.wallColour } : {}) };
}

const key = (f: Facing) => `${f.finish}/${f.colour ?? ""}`;
const parse = (k: string): Facing => {
  const [finish, colour] = k.split("/") as [Finish, Colour | ""];
  return { finish, ...(colour ? { colour } : {}) };
};

/** The facts about a house's outside; null when the ground floor has no closed outline. */
export function exteriorFacts(plan: Pick<PlanDocument, "levels">, appearance: Appearance): ExteriorFacts | null {
  const ground = analyzeEnvelope(plan.levels[0]);
  if (!ground.ok) return null;
  const rear = (plan.levels[0].rearWallId && ground.info.sideOfWall[plan.levels[0].rearWallId]) || "north";
  const front = OPPOSITE_SIDE[rear];
  const named: Record<EnvelopeSide, HouseSide> = { [front]: "front", [rear]: "rear", [LEFT_OF[front]]: "left", [OPPOSITE_SIDE[LEFT_OF[front]]]: "right" } as Record<EnvelopeSide, HouseSide>;

  // Metres of each facing, overall and by side and floor.
  const total = new Map<string, number>();
  const groups = new Map<string, Map<string, number>>();
  const windowStyles = new Map<string, number>();
  let shutters = false;
  const features: FeatureFact[] = [];
  const elements: ElementFact[] = [];
  const pitched = appearance.roofForm === "hipped" || appearance.roofForm === "gabled";
  const sections: SectionFact[] = [];
  const topIndex = plan.levels.length - 1;
  plan.levels.forEach((level, i) => {
    const env = analyzeEnvelope(level);
    if (!env.ok) return;
    const floor = i === 0 ? "ground" : "upper";
    for (const edge of env.info.edges) {
      const wall = level.walls[edge.wallId];
      if (!wall) continue;
      const k = key(facingOf(wall.finish, wall.finishColour, appearance));
      const length = edge.outside.length;
      total.set(k, (total.get(k) ?? 0) + length);
      const g = `${named[edge.facing]}|${floor}`;
      const group = groups.get(g) ?? new Map<string, number>();
      group.set(k, (group.get(k) ?? 0) + length);
      groups.set(g, group);
    }
    for (const o of Object.values(level.openings)) {
      const on = env.info.sideOfWall[o.wallId];
      if (on && o.kind === "window" && o.bay) features.push({ kind: "bay", where: named[on], floor });
      if (on && o.kind === "door" && o.garage) features.push({ kind: "garage", where: named[on], floor });
      if (o.kind !== "window" || !(o.wallId in env.info.sideOfWall)) continue;
      const style = o.style ?? "casement";
      windowStyles.set(style, (windowStyles.get(style) ?? 0) + 1);
      if (o.shutters) shutters = true;
    }
    for (const e of Object.values(level.elements ?? {})) {
      const side = env.info.sideOfWall[e.wallId];
      if (!side) continue;
      if (inRoof(e.kind) && (pitched || e.kind === "dormer")) {
        // As in 3D: only in a pitched roof over the top floor, and not on a gable end (a gabled roof's ridge runs the way its gables are asked to face, else along the longer side).
        if (!pitched || i !== topIndex) continue;
        const house = houseOutline(level)?.ring ?? env.info.outsideRing;
        const across = (k: "x" | "y") => Math.max(...house.map((p) => p[k])) - Math.min(...house.map((p) => p[k]));
        const alongX = ridgeAlongX(across("x"), across("y"), appearance.gableFacing ? ridgeAxis(appearance.gableFacing, rear) : undefined);
        if (appearance.roofForm === "gabled" && (side === "east" || side === "west") === alongX) continue;
      }
      elements.push({ kind: e.kind, where: named[side], ...("roof" in e ? { roof: e.roof } : {}), ...(e.kind === "chimney" && e.finish ? { finish: e.finish } : {}), ...(e.kind === "porch" && e.style ? { style: e.style } : {}), ...(e.kind === "balcony" ? { balustrade: e.balustrade ?? "metal" } : {}) });
    }
  });

  const section = (kind: SectionFact["kind"], facing: EnvelopeSide, roof: SectionRoof, storeys = 1) => sections.push({ kind, where: named[facing], roof: roof.form, covering: sectionRoofFinish(roof.form, roof.finish, appearance.roof), ...(storeys > 1 ? { storeys } : {}) });
  for (const x of extensionParts(plan.levels[0])) section("extension", x.facing, x.extension.roof, storeysOf(plan, x.extension.id));
  for (const { level, wing } of openWingsOf(plan.levels)) if (level.wingRoofs?.[wing.wallId]) section("wing", wing.facing, level.wingRoofs[wing.wallId]);

  const garden: GardenFact[] = groundsOf(plan.levels[0]).map((g) => ({ kind: g.kind, where: named[sideOfGround(plan.levels[0], g)], ...(g.kind === "garage" ? { roof: g.roof } : {}), ...(groundSurface(g) ? { surface: groundSurface(g)! } : {}), ...(groundStyle(g) ? { style: groundStyle(g) } : {}) }));

  const main = parse([...total].sort((a, b) => b[1] - a[1] || (a[0] === key(facingOf(undefined, undefined, appearance)) ? -1 : 1))[0]?.[0] ?? key(facingOf(undefined, undefined, appearance)));
  const mainKey = key(main);
  const storeys = plan.levels.length;
  const accents: FacingAccent[] = [];
  for (const where of HOUSE_SIDES) {
    const byFloor = (["ground", "upper"] as const).map((floor) => {
      const group = groups.get(`${where}|${floor}`);
      if (!group) return [];
      const length = [...group.values()].reduce((a, b) => a + b, 0);
      return [...group]
        .filter(([k]) => k !== mainKey)
        .sort((a, b) => b[1] - a[1])
        .map(([k, l]) => ({ where, floor, ...parse(k), ...(l < length * 0.9 ? { part: true } : {}) }));
    });
    const [g, u] = byFloor;
    // The same facing over every floor of a side is said once, for the side.
    const whole = storeys > 1 && g.length === 1 && u.length === 1 && key(g[0]) === key(u[0]) && !g[0].part && !u[0].part;
    if (storeys === 1 || whole) {
      for (const a of whole ? [g[0]] : g) accents.push({ where: a.where, finish: a.finish, ...(a.colour ? { colour: a.colour } : {}), ...(a.part ? { part: true } : {}) });
    } else accents.push(...g, ...u);
  }

  const [topStyle] = [...windowStyles].sort((a, b) => b[1] - a[1]);
  return {
    main,
    accents: accents.slice(0, 8),
    ...(topStyle && topStyle[0] !== "casement" ? { windowStyle: topStyle[0] as (typeof WINDOW_STYLES)[number] } : {}),
    features: features.slice(0, 8),
    shutters,
    elements: elements.slice(0, 16),
    sections: sections.slice(0, 8),
    garden,
  };
}
