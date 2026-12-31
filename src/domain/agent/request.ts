import { z } from "zod";
import { houseBriefSchema } from "../brief/schema";
import { planDocumentSchema, point2Schema } from "../plan/schema";
import { appearanceSchema, sizingSchema } from "../project/schema";
import { siteSchema } from "../project/site";

export const agentContextSchema = z.object({
  tab: z.enum(["plan", "exterior", "interior"]),
  focus: z
    .object({
      kind: z.enum(["room", "wall", "element", "opening", "extension", "wing", "ground", "house"]),
      id: z.string().max(200),
      /** What the user sees it called, e.g. "Front wall, ground floor". */
      label: z.string().max(120),
      /** For an outside wall or what's on it: the compass side it faces. */
      side: z.enum(["north", "south", "east", "west"]).optional(),
    })
    .nullable()
    .optional(),
  /** A rectangle the user drew on an outside wall, for "here": metres along the wall from its start, and up from its floor. */
  marked: z
    .object({
      wallId: z.string().max(200),
      label: z.string().max(120),
      fromM: z.number().min(0).max(200),
      toM: z.number().min(0).max(200),
      bottomM: z.number().min(0).max(20),
      topM: z.number().min(0).max(20),
    })
    .optional(),
});

export type AgentContext = z.infer<typeof agentContextSchema>;

/** The longest base64 photo a turn takes: the browser shrinks photos to about 1600 px first, well under this. */
export const AGENT_PHOTO_MAX_CHARS = 2_400_000;

/** A photo sent with a turn, e.g. a house the user likes, for the model to look at. Base64, no data: prefix. */
export const agentPhotoSchema = z.object({
  mediaType: z.enum(["image/jpeg", "image/png", "image/webp"]),
  data: z.string().min(1).max(AGENT_PHOTO_MAX_CHARS).regex(/^[A-Za-z0-9+/]+={0,2}$/),
});

export type AgentPhoto = z.infer<typeof agentPhotoSchema>;

const ringSchema = z.array(point2Schema).max(400);

/** How the project sizes its houses, for laying the house out again. A traced site is sent only as the area a house may stand on, in metres: never where in the world it is. */
export const agentSizingSchema = sizingSchema.extend({
  fit: z
    .object({
      area: z.array(z.object({ outer: ringSchema, holes: z.array(ringSchema).max(50) })).max(50),
      rect: z.object({ minX: z.number(), minY: z.number(), maxX: z.number(), maxY: z.number() }).nullable(),
      previous: z.object({ x: z.number(), y: z.number(), rotation: z.number() }).optional(),
    })
    .optional(),
});

/** What the browser sends for one assistant turn. The server keeps no state between turns. */
export const agentRequestSchema = z.object({
  text: z.string().trim().min(1).max(1000),
  /** Earlier turns, as plain text; the plan summary is rebuilt each turn. */
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        text: z.string().max(2000),
        /** For an answer that described a change the house doesn't have: the user undid it, or it couldn't be applied. */
        outcome: z.enum(["undone", "not-applied"]).optional(),
      }),
    )
    .max(20)
    .default([]),
  document: planDocumentSchema,
  brief: houseBriefSchema,
  selectedRoomId: z.string().max(200).nullable().optional(),
  /** Which workspace tab the user is in, and what they have picked there, so "this wall" or "here" has a meaning. */
  context: agentContextSchema.optional(),
  /** The house-wide look, so the assistant can read and change the roof and overall colours. Absent: the default look. */
  appearance: appearanceSchema.optional(),
  /** The plot's size and gaps, so a driveway reaches the street. Never where it is: a traced boundary stays in the browser. */
  site: siteSchema.pick({ plot: true, setbacks: true, place: true }).optional(),
  sizing: agentSizingSchema.optional(),
  /** A photo for this turn only; earlier turns are sent as text. */
  photo: agentPhotoSchema.optional(),
});

export type AgentRequest = z.infer<typeof agentRequestSchema>;
