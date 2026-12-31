import { effectiveRoofPitch } from "@/domain/project/exterior";
import type { Appearance } from "@/domain/project/schema";
import type { Id, PlanDocument } from "@/domain/plan/types";
import { buildBuildingModel } from "./buildingModel";
import { dormerStands } from "./exteriorElements";

/** Whether a dormer at this place on a wall would show on the house's roof as it is, by the rule that draws them. */
export function dormerShows(plan: PlanDocument, look: Appearance, at: { wallId: Id; offset: number; width: number }): boolean {
  const level = plan.levels.find((l) => l.walls[at.wallId]);
  if (!level || (look.roofForm !== "hipped" && look.roofForm !== "gabled")) return false;
  // The model is kept per plan, so asking again as something's dragged costs nothing.
  const model = buildBuildingModel(plan, {
    cutaway: false,
    roof: true,
    dimensions: false,
    landscape: false,
    furniture: false,
    roofForm: look.roofForm,
    roofPitch: effectiveRoofPitch(look),
    ...(look.gableFacing ? { gableFacing: look.gableFacing } : {}),
  });
  return dormerStands(level, model.roofs ?? [], at);
}
