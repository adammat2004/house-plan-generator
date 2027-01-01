import type { z } from "zod";
import type { HouseBrief } from "../brief/schema";
import type { Id, PlanDocument } from "../plan/types";
import type { Appearance } from "../project/schema";
import type { Site } from "../project/site";
import type { HouseSizing } from "./replanHouse";

/**
 * The agent's tools are the only way it changes a plan. Each one runs the
 * domain's validated commands or planners on a copy of the plan, so a bad
 * request comes back as a structured failure the model can read and retry,
 * and nothing the agent does can produce a plan the editor couldn't.
 *
 * Tools never take coordinates from the model: they name rooms by id and say
 * what they want (a side, a size, a goal); the tool works out the geometry.
 */

export interface ToolContext {
  /** The plan as it stands after the tools that already ran this turn. */
  document: PlanDocument;
  brief: HouseBrief;
  /** The house-wide look (wall finish and colour, frames, door, roof) after the tools that already ran this turn. */
  appearance: Appearance;
  /** The plot, when the project has one. */
  site?: Site;
  /** How the project sizes its houses; absent keeps to the house as drawn. */
  sizing?: HouseSizing;
  /** Unique per tool call; prefix for every id the call creates. */
  idPrefix: string;
}

export type ToolOutcome =
  | {
      ok: true;
      kind: "change";
      document: PlanDocument;
      /** One plain sentence about what changed, with the sizes involved. Shown to the user and to the model. */
      summary: string;
      /** Rooms the change touched, so the editor can show them. */
      roomIds: Id[];
      /** Facts the model needs next (ids of rooms the call created). */
      data?: Record<string, unknown>;
      /** The new house-wide look, when the call changed it. */
      appearance?: Appearance;
      /** The project's brief, when the call changed which rooms the house should have. */
      brief?: HouseBrief;
    }
  | { ok: true; kind: "unsupported"; request: string; reason: string }
  /** Work too long for a turn, which the editor does afterwards while the user carries on. */
  | { ok: true; kind: "background"; job: InteriorRequest; summary: string }
  | { ok: false; code: string; message: string };

export interface AgentTool<S extends z.ZodType = z.ZodType> {
  /** snake_case; unique in a registry. */
  name: string;
  /** What it does and when to use it, written for the model. */
  description: string;
  input: S;
  run(context: ToolContext, input: z.infer<S>): ToolOutcome;
}

/** A change the agent made, as listed under its reply. */
export interface AgentChange {
  tool: string;
  summary: string;
  roomIds: Id[];
}

/** Rooms to design in the background; every room that can be when there are none named. */
export interface InteriorRequest {
  wishes: string;
  roomIds?: Id[];
}

export interface AgentFailure {
  tool: string;
  message: string;
}

export interface AgentUnsupported {
  request: string;
  reason: string;
}

/** Progress while a turn runs. */
export type AgentEvent = { type: "thinking" } | { type: "tool"; name: string; ok: boolean; text: string };

export interface AgentTurnResult {
  reply: string;
  document: PlanDocument;
  /** The house-wide look after the turn; present only when a tool changed it. */
  appearance?: Appearance;
  /** The project's brief after the turn; present only when a tool changed it. */
  brief?: HouseBrief;
  changes: AgentChange[];
  failures: AgentFailure[];
  unsupported: AgentUnsupported[];
  /** Rooms for the editor to design in the background once the turn's changes are in. */
  background?: InteriorRequest;
  stopped: "done" | "iteration-cap" | "timeout";
  iterations: number;
  model?: string;
}

/** One line of the server's streamed response: progress, then the result or an error. */
export type AgentStreamEvent = AgentEvent | { type: "result"; result: AgentTurnResult } | { type: "error"; message: string; status: number };
