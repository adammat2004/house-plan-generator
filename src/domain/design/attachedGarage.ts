import { addGarageOn } from "../agent/garage";
import { withPicks, type HouseBrief } from "../brief/schema";
import { applyCommand } from "../commands/apply";
import { GARAGE_DOOR } from "../exterior/catalog";
import { extensionParts } from "../exterior/extensions";
import { rearSideOf } from "../exterior/facing";
import { furnishPlan } from "../furniture/furnish";
import { deriveLevelGeometry } from "../geometry/derive";
import { analyzeEnvelope } from "../geometry/envelope";
import type { PlotLimits } from "./footprint";
import { pickRoomName } from "./program";
import { ROOM_KINDS } from "./roomRules";
import type { Id, PlanDocument, SectionRoof } from "../plan/types";

/**
 * Garages on houses sized from their rooms. The planners lay out rooms people
 * live in, and squeezed a garage in as one more of them: too small for a car,
 * with no way in for one. So the house is planned without its garage, and the
 * garage is built onto a side of the finished house, its door to the street,
 * by the same step the chat uses (`addGarageOn`). It works the same whichever
 * planner made the house, and the garage can be moved, resized or taken off
 * afterwards like any other extension.
 */

export interface GarageWish {
  cars: 1 | 2;
  name: string;
  /** The side it was placed on, when the brief places it. */
  side?: "left" | "right";
}

type RoofForm = "flat" | "hipped" | "gabled";

/** The garages a brief asks for, the bigger first. */
export function garagesOf(brief: HouseBrief): GarageWish[] {
  const picks = brief.rooms ?? (brief.requiredSpaces.includes("garage") ? { garage: 1 } : {});
  return (["double_garage", "garage"] as const).flatMap((pick): GarageWish[] => {
    if (!picks[pick]) return [];
    const u = brief.placements?.[`${pick}#1`]?.u;
    return [{ cars: pick === "double_garage" ? 2 : 1, name: pickRoomName(pick, 1, picks), ...(u === undefined ? {} : { side: u < 0.5 ? "left" : "right" }) }];
  });
}

/** How far a garage stands out from the side of the house, outside, m. */
const widthOf = (g: GarageWish) => (g.cars === 2 ? GARAGE_DOOR.double : GARAGE_DOOR.single) + 1;

/** The brief for the house itself, its target area less what the garages take. */
export function withoutGarages(brief: HouseBrief): HouseBrief {
  const garages = garagesOf(brief);
  if (!garages.length) return brief;
  const area = garages.reduce((sum, g) => sum + ROOM_KINDS[g.cars === 2 ? "double_garage" : "garage"].target, 0);
  const house: HouseBrief = {
    ...brief,
    requiredSpaces: brief.requiredSpaces.filter((s) => s !== "garage"),
    ...(brief.targetArea ? { targetArea: Math.max(1, brief.targetArea - area) } : {}),
  };
  if (!brief.rooms) return house;
  const picks = { ...brief.rooms };
  delete picks.garage;
  delete picks.double_garage;
  return withPicks(house, picks);
}

/** The plot left for the house once its garages stand beside it. */
export function plotBeside(plot: PlotLimits | undefined, garages: readonly GarageWish[]): PlotLimits | undefined {
  return plot?.maxWidth ? { ...plot, maxWidth: plot.maxWidth - garages.reduce((sum, g) => sum + widthOf(g), 0) } : plot;
}

/** The roof garages are given; a project with another roof form changes them to match (`matchGarageRoofs`). */
const ROOF: RoofForm = "hipped";

/** Covering a window costs a side this much; standing back from the front, this much a metre; no door through to the house, this much. */
const COST = { window: 1, back: 0.6, apart: 2, otherSide: 100 } as const;

/** One garage on whichever side suits the house better; null when neither side takes it. */
function attachOne(document: PlanDocument, idPrefix: string, wish: GarageWish, roof: RoofForm): { document: PlanDocument; side: "left" | "right" } | null {
  let best: { document: PlanDocument; side: "left" | "right"; cost: number } | null = null;
  const before = document.levels[0];
  const rear = rearSideOf(before);
  const toStreet = (p: { x: number; y: number }) => (rear === "north" ? -p.y : rear === "south" ? p.y : rear === "east" ? -p.x : p.x);
  const env = analyzeEnvelope(before);
  if (!env.ok) return null;
  const street = Math.max(...env.info.axisRing.map(toStreet));
  for (const side of ["left", "right"] as const) {
    const made = addGarageOn(document, `${idPrefix}-`, side, wish.cars, roof);
    if (!made.ok) continue;
    const level = made.document.levels[0];
    const parts = extensionParts(level).find((x) => x.extension.roomId === made.roomId)!;
    const windows = Object.values(before.openings).filter((o) => o.kind === "window" && !level.openings[o.id]).length;
    const axes = deriveLevelGeometry(level).axes;
    const back = street - Math.max(...[parts.sideAId, parts.sideBId].map((w) => toStreet(axes.get(w)!.start)));
    const through = Object.values(level.openings).some((o) => o.wallId === parts.innerWallId && o.kind === "door");
    const cost = windows * COST.window + back * COST.back + (through ? 0 : COST.apart) + (wish.side && wish.side !== side ? COST.otherSide : 0);
    if (best && cost >= best.cost) continue;
    const named = applyCommand(made.document, { type: "updateRoom", roomId: made.roomId, changes: { name: wish.name } });
    if (named.ok) best = { document: named.document, side, cost };
  }
  return best;
}

/** The candidates with their garages built on, under `roof` when it's given. One whose house has no side for them is left out. `sides` says where each went. */
export function attachGarages<T extends { document: PlanDocument; notes: string[] }>(candidates: readonly T[], garages: readonly GarageWish[] | undefined, options: { idPrefix?: string; roof?: RoofForm } = {}): Array<T & { sides: Array<"left" | "right"> }> {
  if (!garages?.length) return candidates.map((c) => ({ ...c, sides: [] }));
  return candidates.flatMap((c) => {
    let document = c.document;
    const notes = [...c.notes];
    const sides: Array<"left" | "right"> = [];
    const prefix = options.idPrefix ?? document.id.replace(/-plan$/, "");
    for (const [i, wish] of garages.entries()) {
      const made = attachOne(document, `${prefix}-car${i + 1}`, wish, options.roof ?? ROOF);
      if (!made) return [];
      document = made.document;
      sides.push(made.side);
      const area = ROOM_KINDS[wish.cars === 2 ? "double_garage" : "garage"].target;
      notes.push(`The ${wish.cars === 2 ? "double" : "single"} garage is built onto the ${made.side} of the house, about ${area} m² on top of its rooms.`);
    }
    // A house furnished already has its garage furnished to match; the rest are furnished once picked.
    if (Object.keys(c.document.levels[0].furniture).length) document = furnishPlan(document, `${prefix}-car`);
    return [{ ...c, document, notes, sides }];
  });
}

/** A floor's garages that were built onto the house. */
const attachedTo = (document: PlanDocument): Id[] => {
  const ground = document.levels[0];
  return Object.values(ground.extensions ?? {}).filter((x) => ground.rooms[x.roomId]?.type === "garage").map((x) => x.id);
};

/** The house with the garages built onto it taken off. */
export function detachGarages(document: PlanDocument): PlanDocument {
  let doc = document;
  for (const extensionId of attachedTo(document)) {
    const result = applyCommand(doc, { type: "deleteExtension", levelId: document.levels[0].id, extensionId });
    if (result.ok) doc = result.document;
  }
  return doc;
}

/** The house with its garages under the same kind of roof as the rest of it. */
export function matchGarageRoofs(document: PlanDocument, form: RoofForm | undefined): PlanDocument {
  let doc = document;
  const ground = document.levels[0];
  const roof: SectionRoof = { form: form ?? "flat" };
  for (const extensionId of attachedTo(document)) {
    const result = applyCommand(doc, { type: "updateExtension", levelId: ground.id, extensionId, changes: { roof } });
    if (result.ok) doc = result.document;
  }
  return doc;
}
