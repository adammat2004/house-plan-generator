import { z } from "zod";
import { roomsToDesign } from "../interior/roomDesign";
import type { AgentTool, ToolOutcome } from "./types";

/**
 * The assistant's way into designing rooms in the background. A turn has
 * under a minute, which a whole house doesn't fit in, so the tool only says
 * which rooms and what was asked; the editor's queue does them one by one
 * (editor/state/interiorJobs.ts).
 */

const input = z.object({
  wishes: z.string().max(1000).describe("What the user asked for, in their own words and in full: style, colours, materials, who it's for, and anything for particular rooms. Empty when they left it to you."),
  roomIds: z.array(z.string().min(1)).max(80).optional().describe("Only these rooms, by id from the plan summary. Leave it out for the whole house."),
});

const designInterior: AgentTool<typeof input> = {
  name: "design_interior",
  description:
    "Start designing the inside of the whole house, or of the rooms given, in the background: paint, floors, furniture, lighting and finishing touches, room by room, as one scheme. It replaces the furniture in those rooms, leaves pinned rooms alone, and moves no walls. It returns at once; the rooms arrive in the editor over the next few minutes.",
  input,
  run({ document }, { wishes, roomIds }): ToolOutcome {
    const rooms = roomsToDesign(document, roomIds);
    if (!rooms.length) return { ok: false, code: "no-rooms", message: roomIds ? "None of those rooms can be designed: they're pinned, not on the plan, or of a kind with nothing to furnish." : "The house has no rooms to design yet." };
    const names = rooms.map(({ room }) => room.name);
    return { ok: true, kind: "background", job: { wishes, ...(roomIds ? { roomIds: rooms.map(({ room }) => room.id) } : {}) }, summary: `Started designing ${names.length > 4 ? `${names.length} rooms` : names.join(", ")} in the background.` };
  },
};

export const designInteriorTools: AgentTool[] = [designInterior as unknown as AgentTool];
