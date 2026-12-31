import { z } from "zod";
import { compassSide, rearSideOf } from "../exterior/facing";
import { withKnockOns } from "./knockOns";
import { bayFits } from "./bays";
import { runAll } from "./exteriorTools";
import { addGarageOn } from "./garage";
import type { AgentTool, ToolOutcome } from "./types";

function tool<S extends z.ZodType>(definition: AgentTool<S>): AgentTool {
  return definition as unknown as AgentTool;
}
const fail = (code: string, message: string): ToolOutcome => ({ ok: false, code, message });

const addBay = tool({
  name: "add_bay_window",
  description: "Turn a window into a bay standing out from the wall, under a small roof of its own. It takes the window nearest the place given, widened to suit. floors \"both\" runs it up through two floors. Sides are as seen from the street.",
  input: z.object({ side: z.enum(["front", "back", "left", "right"]).optional(), at: z.enum(["left", "centre", "right"]).describe("Where along that side, seen from outside facing it."), floors: z.enum(["ground", "both"]).optional() }),
  run({ document, idPrefix }, { side, at, floors }) {
    const facing = compassSide(side ?? "front", rearSideOf(document.levels[0]));
    const { low, high } = bayFits(document.levels, facing, at, floors === "both");
    if (!low) return fail("no-space", "No window there has the room to become a bay. Add or move a window first.");
    const result = runAll(document, [low.command], idPrefix);
    if (!result.ok) return result;
    const both = high ? runAll(result.document, [high.command], `${idPrefix}u-`) : null;
    const done = both?.ok ? both.document : result.document;
    const short = floors === "both" && !both?.ok ? " It couldn't go up to the floor above." : "";
    return { ok: true, kind: "change", document: done, summary: `Made a ${both?.ok ? "two-storey " : ""}bay window on the ${side ?? "front"}.${short}`, roomIds: [] };
  },
});

const addGarage = tool({
  name: "add_garage",
  description: "Build a garage onto the left or right of the house (as seen from the street), its door facing the street and a drive to it. cars is 1 or 2.",
  input: z.object({ side: z.enum(["left", "right"]), cars: z.number().int().min(1).max(2).optional() }),
  run({ document, idPrefix, appearance }, { side, cars }) {
    const made = addGarageOn(document, `${idPrefix}garage-`, side, cars === 2 ? 2 : 1, appearance?.roofForm);
    if (!made.ok) return fail("no-space", `The garage can't go there: ${made.message}.`);
    return { ok: true, kind: "change", document: made.document, summary: `Added a ${cars === 2 ? "double" : "single"} garage on the ${side}.`, roomIds: [made.roomId] };
  },
});

export const bayGarageTools: AgentTool[] = [withKnockOns(addBay), withKnockOns(addGarage)];
