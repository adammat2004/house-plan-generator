import type { HouseBrief } from "../brief/schema";
import type { PlanDocument } from "../plan/types";
import type { Placement } from "../site/buildable";
import type { SiteFit } from "../site/fit";
import type { Footprint } from "./footprint";
import type { DesignIntent, RoomGoal } from "./intent";
import type { GarageWish } from "./attachedGarage";

/**
 * The boundary between intent and geometry. A planner receives a structured
 * intent and the plan it applies to, and returns complete, validated plan
 * documents. It never mutates its inputs and must be deterministic for a
 * given request, so results can be reproduced and debugged.
 */
export interface PlanningRequest {
  intent: DesignIntent;
  /** The plan the request starts from (its envelope, rear wall, …). */
  source: PlanDocument;
  /** The project's brief, for intents that act on part of a plan. */
  brief: HouseBrief;
  /** Prefix for every id the planner creates (documents, walls, rooms, openings). */
  idPrefix: string;
  /** The brief's free-text notes have already been read into its structured fields. */
  instructionsRead?: boolean;
  /** For houses sized from the rooms on a traced site: where a house may go. Layouts that fit nowhere are left out. */
  site?: SiteFit;
  /**
   * For a house the user drew: when the rooms don't suit it, size, add or
   * leave out rooms until they do, and say so, rather than refuse
   * (fillShape.ts). A house with walls at an angle is always filled this way.
   */
  fill?: boolean;
  /** Rooms in the basement the house gets once it's planned; the brief no longer asks for one. */
  basement?: readonly string[];
  /** Garages to build onto the finished house; the brief no longer asks for them as rooms. */
  garages?: readonly GarageWish[];
}

export interface PlanCandidate {
  document: PlanDocument;
  /** One line describing the idea behind this layout. */
  summary: string;
  /** Compromises made to satisfy the brief, e.g. rooms merged to fit. */
  notes: string[];
  /** Index of the candidate within its request; with the request, reproduces the result. */
  seed: number;
  /** Which arrangement of the planner produced a whole-plan layout, for "generate similar". */
  arrangement?: string;
  /** For layouts whose house size was chosen from the rooms: the outside size and its shape. */
  footprint?: Footprint;
  /** Room changes: a short name for the option, the goal it pursues, and a key that identifies it across requests. */
  title?: string;
  goal?: RoomGoal;
  variant?: string;
  /** For partial redesigns: the rooms the candidate changed. Absent for whole-plan layouts. */
  changedRoomIds?: string[];
  /** On a traced site: where the house goes, in the site's frame. */
  placement?: Placement;
}

export interface PlanningIssue {
  code: "unsupported-intent" | "does-not-fit" | "invalid-source" | "room-pinned";
  message: string;
  /** The user's own house is too small for the brief; sizing houses from the rooms would work. */
  tooSmall?: boolean;
}

export interface PlanningResult {
  candidates: PlanCandidate[];
  issues: PlanningIssue[];
}

export interface LayoutPlanner {
  /** Stable identifier recorded on every plan it generates. */
  readonly id: string;
  plan(request: PlanningRequest): Promise<PlanningResult>;
}
