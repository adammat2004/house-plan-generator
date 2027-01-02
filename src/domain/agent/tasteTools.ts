import { z } from "zod";
import { SPACE_LABEL, SPACES, withSpace } from "../design/taste";
import { INTERIOR_STYLE_LABEL, INTERIOR_STYLES } from "../project/schema";
import type { AgentTool, ToolOutcome } from "./types";

/** The assistant's tool for what the user likes: the whole house's interior style, and open or separate living spaces. */

const input = z.object({
  interiorStyle: z.enum(INTERIOR_STYLES).optional().describe("How the rooms should feel. The furniture's designs and colours follow it in every room without a style of its own."),
  livingSpaces: z.enum(SPACES).optional().describe("open: kitchen, dining and living run together. separate: rooms with doors. It shapes the next layouts; it moves no walls."),
});

const setStylePreferences: AgentTool<typeof input> = {
  name: "set_style_preferences",
  description:
    "Record what the user likes for the whole house: an interior style, open-plan or separate living spaces, or both. Use it when they say how they want the house to feel (\"I like cosy rooms\", \"modern inside\"). It changes the designs and colours of the furniture all over the house to suit the style, which the user sees at once, but moves no walls: to open up the plan they have, use merge_rooms or replan_house as well.",
  input,
  run({ document, brief, appearance }, { interiorStyle, livingSpaces }): ToolOutcome {
    if (!interiorStyle && !livingSpaces) return { ok: false, code: "invalid", message: "Give an interior style, open or separate living spaces, or both." };
    const likes = [...(interiorStyle ? [`${INTERIOR_STYLE_LABEL[interiorStyle].toLowerCase()} rooms`] : []), ...(livingSpaces ? [livingSpaces === "open" ? "open-plan living" : SPACE_LABEL.separate.toLowerCase()] : [])];
    return {
      ok: true,
      kind: "change",
      document,
      summary: `Noted that you like ${likes.join(" and ")}.${interiorStyle && interiorStyle !== appearance.interiorStyle ? ` The furniture now has ${INTERIOR_STYLE_LABEL[interiorStyle].toLowerCase()} designs and colours in every room without a style of its own.` : ""}${livingSpaces ? " No walls moved: the next layout follows it." : ""}`,
      roomIds: [],
      ...(interiorStyle ? { appearance: { ...appearance, interiorStyle } } : {}),
      ...(livingSpaces ? { brief: withSpace(brief, livingSpaces) } : {}),
    };
  },
};

export const tasteTools: AgentTool[] = [setStylePreferences as unknown as AgentTool];
