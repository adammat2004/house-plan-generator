import { z } from "zod";
import { houseBriefSchema } from "../brief/schema";
import { planDocumentSchema } from "../plan/schema";

export const agentContextSchema = z.object({
  tab: z.enum(["plan", "exterior", "interior"]),
  focus: z
    .object({
      kind: z.enum(["room", "wall", "element", "opening", "house"]),
      id: z.string().max(200),
      /** What the user sees it called, e.g. "Front wall, ground floor". */
      label: z.string().max(120),
      /** For an outside wall or what's on it: the compass side it faces. */
      side: z.enum(["north", "south", "east", "west"]).optional(),
    })
    .nullable()
    .optional(),
});

export type AgentContext = z.infer<typeof agentContextSchema>;

/** What the browser sends for one assistant turn. The server keeps no state between turns. */
export const agentRequestSchema = z.object({
  text: z.string().trim().min(1).max(1000),
  /** Earlier turns, as plain text; the plan summary is rebuilt each turn. */
  history: z
    .array(z.object({ role: z.enum(["user", "assistant"]), text: z.string().max(2000) }))
    .max(20)
    .default([]),
  document: planDocumentSchema,
  brief: houseBriefSchema,
  selectedRoomId: z.string().max(200).nullable().optional(),
  /** Which workspace tab the user is in, and what they have picked there, so "this wall" or "here" has a meaning. */
  context: agentContextSchema.optional(),
});

export type AgentRequest = z.infer<typeof agentRequestSchema>;
