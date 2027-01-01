import type { HouseBrief } from "../brief/schema";
import { normaliseBrief } from "../brief/schema";
import { cleanPicks, type RoomPicks } from "../brief/rooms";
import { applyCommand } from "../commands/apply";
import { createPlanDocument } from "../commands/factory";
import { CommandFailure } from "../commands/ops";
import type { PlanningResult } from "../design/planner";
import { planLayouts } from "../design/stripPlanner";
import { analyzeEnvelope, type EnvelopeInfo, type EnvelopeSide } from "../geometry/envelope";
import { edgeNormal, normalizeRing, outlineEdges, SIDE_NORMAL } from "../geometry/outline";
import type { Ring } from "../geometry/polygons";
import type { PlanDocument, Point2 } from "../plan/types";
import { generatedPlans } from "./generatedPlans";
import { projectFromPlan, type ProjectDocument } from "./schema";

/**
 * A project started from a house someone drew: the outline is theirs and
 * stays as drawn, and the rooms they asked for are laid out inside it.
 */

/** A house's outside, as drawn. */
export interface DrawnHouse {
  /** Corners on the outside faces, any way round, any way up from the origin. */
  outline: readonly Point2[];
  /** Which side of the house the garden is. */
  garden: EnvelopeSide;
}

/** The empty house for an outline, or what stops it being one. */
export function shellOf(drawn: DrawnHouse, options: { id: string; name?: string; idPrefix?: string }): { ok: true; plan: PlanDocument } | { ok: false; message: string } {
  let plan: PlanDocument;
  try {
    plan = createPlanDocument({ ...options, outline: [...drawn.outline] });
  } catch (error) {
    if (error instanceof CommandFailure) return { ok: false, message: error.issues[0]?.message ?? "That outline can't be a house." };
    throw error;
  }
  const env = analyzeEnvelope(plan.levels[0]);
  if (!env.ok) return { ok: false, message: env.message };
  const marked = applyCommand(plan, { type: "setRearWall", wallId: gardenWall(plan, env.info, drawn.garden) });
  return { ok: true, plan: marked.ok ? marked.document : plan };
}

/** The wall that looks onto the garden: the longest on that side, counting walls at an angle for less the more they turn away. */
function gardenWall(plan: PlanDocument, info: EnvelopeInfo, garden: EnvelopeSide): string {
  if (!info.angled) return info.sides[garden];
  const to = SIDE_NORMAL[garden];
  const worth = outlineEdges(info.axisRing).map((e) => {
    const n = edgeNormal(e);
    return e.length * Math.max(0, n.x * to.x + n.y * to.y) ** 3;
  });
  return plan.levels[0].envelope.wallIds[worth.indexOf(Math.max(...worth))];
}

/** Layouts of the asked-for rooms inside a drawn house. */
export function layoutsInside(shell: PlanDocument, brief: HouseBrief, options: { count: number; idPrefix: string }): PlanningResult {
  return planLayouts({ intent: { action: "generate_layouts", brief, count: options.count }, source: shell, brief, idPrefix: options.idPrefix, fill: true });
}

/** The project for a drawn house: its empty shell, and the layouts made in it with the first one open. */
export function projectFromOutline(
  drawn: DrawnHouse,
  brief: HouseBrief,
  options: { id: string; idPrefix: string; now: string; name: string; count?: number },
): { ok: true; project: ProjectDocument } | { ok: false; message: string } {
  const normalised = normaliseBrief(brief);
  const shell = shellOf(drawn, { id: `${options.id}-shell`, name: options.name, idPrefix: `${options.idPrefix}-shell` });
  if (!shell.ok) return shell;
  const result = layoutsInside(shell.plan, normalised, { count: options.count ?? 4, idPrefix: options.idPrefix });
  if (!result.candidates.length) return { ok: false, message: result.issues[0]?.message ?? "These rooms don't fit in this outline." };
  const label = "My outline";
  const plans = generatedPlans(result.candidates, { id: shell.plan.id, label }, { ...options, brief: normalised });
  const base = projectFromPlan(shell.plan, { now: options.now, brief: normalised, label });
  return { ok: true, project: { ...base, id: options.id, name: options.name, activePlanId: plans[0].id, plans: [...base.plans, ...plans] } };
}

/** Ordinary rooms for a house with this much floor on all its storeys together, m²: what to start from, for someone to change. */
export function roomsForArea(area: number): RoomPicks {
  const steps: Array<[number, RoomPicks]> = [
    [62, { master_bedroom: 1, family_bathroom: 1, open_plan: 1 }],
    [105, { master_bedroom: 1, double_bedroom: 1, family_bathroom: 1, open_plan: 1 }],
    [150, { master_bedroom: 1, double_bedroom: 2, ensuite: 1, family_bathroom: 1, open_plan: 1, utility: 1 }],
    [220, { master_bedroom: 1, double_bedroom: 3, ensuite: 1, family_bathroom: 1, wc: 1, open_plan: 1, living_room: 1, utility: 1 }],
    [340, { master_bedroom: 1, double_bedroom: 3, ensuite: 1, family_bathroom: 2, wc: 1, open_plan: 1, living_room: 1, office: 1, utility: 1 }],
    [500, { master_bedroom: 1, double_bedroom: 4, ensuite: 1, family_bathroom: 3, wc: 1, open_plan: 1, living_room: 1, dining_room: 1, office: 1, utility: 1 }],
  ];
  const large: RoomPicks = { master_bedroom: 1, double_bedroom: 5, ensuite: 1, family_bathroom: 3, wc: 2, open_plan: 1, living_room: 2, dining_room: 1, office: 2, utility: 1 };
  return cleanPicks(steps.find(([most]) => area < most)?.[1] ?? large);
}

/** An outline in a link: "0,0_12,0_12,9_0,9", in metres. */
export const outlineToText = (ring: readonly Point2[]): string => ring.map((p) => `${Number(p.x.toFixed(3))},${Number(p.y.toFixed(3))}`).join("_");

export function outlineFromText(text: string | null): Ring | null {
  if (!text || text.length > 4000) return null;
  const points = text.split("_").map((pair) => pair.split(",").map(Number));
  if (points.length < 3 || points.some((p) => p.length !== 2 || !p.every(Number.isFinite))) return null;
  const ring = normalizeRing(points.map(([x, y]) => ({ x, y })));
  return ring.length >= 3 ? ring : null;
}
