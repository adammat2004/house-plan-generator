import type { PlanVariantMeta, Sizing } from "@/domain/project/schema";
import type { DesignView, Mode, Workspace } from "./stores";

/**
 * The four pages of Layout, as people see them: Plot, Rooms, Layouts and
 * Floor plan (in the code: map, requirements, explore, refine), and Finish
 * (review), which is a place of its own in the top bar.
 * They're a view over the session's workspace and design view, not separate
 * state:
 *
 *   workspace + designView        step
 *   site                     →    map            (the plot and the garden side)
 *   brief                    →    requirements   (the rooms)
 *   design + board           →    explore        (the layouts side by side)
 *   design + plan            →    refine         (one plan: as a plan, furnished, or in 3D)
 *   design + variations      →    refine         (comparing one room's options)
 *   review                   →    review         (the chosen design, summed up)
 *
 * How a plan is drawn (2D plan, furnished, 3D) is a separate choice, not a
 * step. goToStep (shell/tools.ts) goes the other way.
 */
export type Step = "map" | "requirements" | "explore" | "refine" | "review";

/** Layout's pages, in the order a house comes together. */
export const LAYOUT_PAGES: ReadonlyArray<{ id: Exclude<Step, "review">; label: string }> = [
  { id: "map", label: "Plot" },
  { id: "requirements", label: "Rooms" },
  { id: "explore", label: "Layouts" },
  { id: "refine", label: "Floor plan" },
];

/**
 * The app's four places, in the order most people visit them: the one row of
 * navigation in the top bar. A view over the session's mode and workspace:
 * Finish is the review workspace, the rest are the modes.
 */
export type Place = "layout" | "outside" | "inside" | "finish";

export const PLACES: ReadonlyArray<{ id: Place; label: string; key: string }> = [
  { id: "layout", label: "Layout", key: "1" },
  { id: "outside", label: "Outside", key: "2" },
  { id: "inside", label: "Inside", key: "3" },
  { id: "finish", label: "Finish", key: "4" },
];

export function placeOf(session: { mode: Mode; workspace: Workspace }): Place {
  if (session.mode === "exterior") return "outside";
  if (session.mode === "interior") return "inside";
  return session.workspace === "review" ? "finish" : "layout";
}

export function stepOf(session: { workspace: Workspace; designView: DesignView }): Step {
  switch (session.workspace) {
    case "site":
      return "map";
    case "brief":
      return "requirements";
    case "review":
      return "review";
    case "design":
      return session.designView === "board" ? "explore" : "refine";
  }
}

/**
 * Whether a step has something to show. Refine and Review need a plan: any
 * generated layout, or the user's own house when the project wasn't sized
 * from its rooms (a rooms-first project's starting shell is an empty
 * rectangle).
 */
export function stepAvailable(project: { plans: ReadonlyArray<Pick<PlanVariantMeta, "origin">>; sizing: Sizing | undefined }, step: Step): boolean {
  if (step === "map" || step === "requirements" || step === "explore") return true;
  return project.sizing?.footprint !== "auto" || project.plans.some((p) => p.origin.kind === "generated");
}

/** Why a step can't be opened yet, for its tooltip. */
export const STEP_UNAVAILABLE = "Generate layouts first";
