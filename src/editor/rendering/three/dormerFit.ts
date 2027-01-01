import { effectiveRoofPitch } from "@/domain/project/exterior";
import type { Appearance } from "@/domain/project/schema";
import type { Id, PlanDocument } from "@/domain/plan/types";
import { buildBuildingModel } from "./buildingModel";
import { ELEMENT_LIMITS } from "@/domain/exterior/catalog";
import { dormerStands, inRoofFits } from "./exteriorElements";

/** Whether a dormer at this place on a wall would show on the house's roof as it is, by the rule that draws them. */
export function dormerShows(plan: PlanDocument, look: Appearance, at: { wallId: Id; offset: number; width: number }): boolean {
  const level = plan.levels.find((l) => l.walls[at.wallId]);
  if (!level || (look.roofForm !== "hipped" && look.roofForm !== "gabled")) return false;
  return dormerStands(level, roofsOf(plan, look), at);
}

/** Whether solar panels or a rooflight above this wall would show: anywhere on a flat roof, else where the slope has room. */
export function roofTakes(plan: PlanDocument, look: Appearance, kind: "solar" | "rooflight", at: { wallId: Id; offset: number; width: number }): boolean {
  const level = plan.levels.find((l) => l.walls[at.wallId]);
  if (!level) return false;
  if (look.roofForm !== "hipped" && look.roofForm !== "gabled") return true;
  return inRoofFits(level, roofsOf(plan, look), at, ELEMENT_LIMITS[kind].depth.min);
}

function roofsOf(plan: PlanDocument, look: Appearance) {
  // The model is kept per plan, so asking again as something's dragged costs nothing.
  const model = buildBuildingModel(plan, {
    cutaway: false,
    roof: true,
    dimensions: false,
    landscape: false,
    furniture: false,
    roofForm: look.roofForm as "hipped" | "gabled",
    roofPitch: effectiveRoofPitch(look),
    ...(look.gableFacing ? { gableFacing: look.gableFacing } : {}),
  });
  return model.roofs ?? [];
}
