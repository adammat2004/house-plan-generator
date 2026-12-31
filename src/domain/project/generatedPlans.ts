import type { HouseBrief } from "../brief/schema";
import type { PlanCandidate } from "../design/planner";
import { layoutNames } from "../design/layoutNames";
import type { Id } from "../plan/types";
import { nextPlanLabel, type PlanVariant } from "./schema";

/** Layouts as a new project's plans, hung off the plan they were made from. */
export function generatedPlans(
  candidates: readonly PlanCandidate[],
  from: { id: Id; label: string },
  options: { id: string; idPrefix: string; now: string; name: string; brief: HouseBrief },
): PlanVariant[] {
  const titles = layoutNames(candidates.map((c) => c.document.levels[0]));
  const labels = [from.label];
  return candidates.map((c, i) => {
    const label = nextPlanLabel(labels);
    labels.push(label);
    return {
      id: `${options.id}-${i + 1}`,
      label,
      parentId: from.id,
      origin: {
        kind: "generated",
        requestId: options.idPrefix,
        planner: "strip-planner-v1",
        seed: c.seed,
        summary: c.summary,
        notes: c.notes,
        ...(c.arrangement ? { arrangement: c.arrangement } : {}),
        ...(c.variant ? { variant: c.variant } : {}),
        title: titles[i],
        brief: options.brief,
        at: options.now,
      },
      scope: { kind: "plan" },
      createdAt: options.now,
      document: { ...c.document, id: `${options.id}-${i + 1}`, name: options.name },
    };
  });
}
