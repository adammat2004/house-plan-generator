import { z } from "zod";
import { INTERIOR_STYLES } from "../plan/schema";
import { roomFactsSchema, type RoomDesign } from "./roomDesign";

/** One room for the AI to design. The browser asks for each of a house's rooms in turn; the server keeps nothing. */
export const roomDesignRequestSchema = z.object({
  /** What the person asked for, in their words; empty leaves it to the AI. */
  wishes: z.string().max(1000),
  /** The house's interior style, when they've said what they like. */
  style: z.enum(INTERIOR_STYLES).nullable(),
  room: roomFactsSchema,
  /** The rooms designed so far, a line each, so the house belongs together. */
  soFar: z.array(z.string().max(600)).max(12),
});

export type RoomDesignRequest = z.infer<typeof roomDesignRequestSchema>;

/**
 * The server's answer. `next` says what a failure means for the rest of the
 * house: "retry" this room shortly, leave it and go on ("skip"), or "stop",
 * because every room would fail the same way.
 */
export type RoomDesignReply = { ok: true; design: RoomDesign } | { ok: false; message: string; next: "retry" | "skip" | "stop" };
