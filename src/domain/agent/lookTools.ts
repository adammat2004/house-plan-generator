import { z } from "zod";
import { EXTERIOR_FINISH_LABEL, EXTERIOR_FINISHES, GABLE_FACINGS, takesWallColour, WALL_COLOURS } from "../exterior/catalog";
import { applyExteriorPreset, EXTERIOR_PRESET_IDS, EXTERIOR_PRESETS, setExteriorAppearance, type ExteriorChange } from "../project/exterior";
import { DOOR_COLOURS, EXTERIOR_STYLES, FRAME_FINISHES, ROOF_FINISHES, ROOF_FINISHES_FOR, ROOF_FORMS } from "../project/schema";
import { matchPhoto, photoReadingSchema } from "./photoMatch";
import type { AgentTool, ToolOutcome } from "./types";

/**
 * The assistant's tools for the house as a whole: the roof, the overall
 * wall finish and colours, and matching a photo. They change the project's
 * look (ADR 0019) rather than the plan, and return it with the plan.
 */

function tool<S extends z.ZodType>(definition: AgentTool<S>): AgentTool {
  return definition as unknown as AgentTool;
}
const fail = (code: string, message: string): ToolOutcome => ({ ok: false, code, message });
const words = (s: string) => s.replace(/_/g, " ");

const setHouseLook = tool({
  name: "set_house_look",
  description:
    "Change the house-wide look: the roof's shape (hipped, gabled, flat), covering and pitch, which way a gabled roof's gable ends face (front: the main gable faces the street; sides: the ridge runs along the street), the overall wall finish and colour (walls with a finish of their own keep it), window frame colour, front door colour, or a whole style preset. Give only what should change. Walls can also be limestone, charred_timber (black boards), metal and concrete.",
  input: z.object({
    preset: z.enum(EXTERIOR_PRESET_IDS).optional().describe("Apply a whole style first; other fields then adjust it."),
    roofForm: z.enum(ROOF_FORMS).optional(),
    roof: z.enum(ROOF_FINISHES).optional().describe("membrane and living (planted sedum) only lie flat; slate, tile, shingle and thatch only on a pitched roof; zinc and copper on either."),
    roofPitchDegrees: z.number().min(15).max(55).optional().describe("Hipped 20-45, gabled 20-50."),
    gables: z.enum([...GABLE_FACINGS, "auto"]).optional().describe("auto puts the gable ends on the shorter sides."),
    walls: z.enum(EXTERIOR_FINISHES).optional(),
    wallColour: z.enum(WALL_COLOURS).optional().describe("Only for white_render, dark_render, painted_brick and weatherboard."),
    frames: z.enum(FRAME_FINISHES).optional(),
    frontDoor: z.enum(DOOR_COLOURS).optional(),
    style: z.enum(EXTERIOR_STYLES).optional().describe("The architectural style AI photos are drawn in."),
  }),
  run({ document, appearance }, input) {
    if (Object.values(input).every((v) => v === undefined)) return fail("invalid", "Say what to change.");
    const finish = input.walls ?? (input.preset ? undefined : appearance.exterior);
    if (input.wallColour && finish && !takesWallColour(finish)) return fail("invalid", `${EXTERIOR_FINISH_LABEL[finish]} keeps its own colour; only render, painted brick and weatherboard take one.`);
    const form = input.roofForm ?? appearance.roofForm ?? "flat";
    if (input.roof && !input.preset && !ROOF_FINISHES_FOR[form].includes(input.roof)) return fail("invalid", `A ${form} roof can't be covered in ${input.roof}. It takes ${ROOF_FINISHES_FOR[form].join(", ")}.`);
    let look = input.preset ? applyExteriorPreset(appearance, input.preset) : appearance;
    const change: ExteriorChange = {
      ...(input.roofForm ? { roofForm: input.roofForm } : {}),
      ...(input.roof ? { roof: input.roof } : {}),
      ...(input.roofPitchDegrees !== undefined ? { roofPitch: input.roofPitchDegrees } : {}),
      ...(input.gables ? { gableFacing: input.gables === "auto" ? undefined : input.gables } : {}),
      ...(input.walls ? { exterior: input.walls } : {}),
      ...(input.wallColour ? { wallColour: input.wallColour } : {}),
      ...(input.frames ? { frames: input.frames } : {}),
      ...(input.frontDoor ? { doorColour: input.frontDoor } : {}),
      ...(input.style ? { exteriorStyle: input.style } : {}),
    };
    look = setExteriorAppearance(look, change);
    const parts = [
      input.preset ? `the ${EXTERIOR_PRESETS[input.preset].label.toLowerCase()} style` : "",
      input.roofForm || input.roof || input.roofPitchDegrees !== undefined ? `a ${look.roofPitch ? `${look.roofPitch}° ` : ""}${look.roofForm ?? "flat"} ${words(look.roof)} roof` : "",
      input.gables ? (input.gables === "front" ? "the gable facing the street" : input.gables === "sides" ? "the gables at the sides" : "the gables on the shorter sides") : "",
      input.walls || input.wallColour ? `${look.wallColour ? `${words(look.wallColour)} ` : ""}${EXTERIOR_FINISH_LABEL[look.exterior].toLowerCase()} walls` : "",
      input.frames ? `${input.frames} frames` : "",
      input.frontDoor ? `a ${input.frontDoor} front door` : "",
      input.style ? `a ${words(input.style)} style for photos` : "",
    ].filter(Boolean);
    return { ok: true, kind: "change", document, appearance: look, summary: `Gave the house ${parts.join(", ")}.`, roomIds: [] };
  },
});

const matchPhotoTool = tool({
  name: "match_photo",
  description:
    "Make the outside of the house match a photo the user attached, in one go: roof, wall facings floor by floor and side by side, frames, front door, windows (their style and how many across the front), porch, bay windows, garage, chimneys and dormers. It replaces the house's own wall finishes, front windows, porches, chimneys and dormers with the photo's. Look carefully and fill in every field; use null where the photo doesn't show something. Sides are as seen standing in front of the house: left and right are the viewer's.",
  input: photoReadingSchema.omit({ isHouse: true, isRoom: true, summary: true, shape: true, frontage: true, frontDoorAt: true }),
  run({ document, appearance, idPrefix }, reading) {
    const result = matchPhoto(document, appearance, { ...reading, isHouse: true, isRoom: false, summary: "", shape: null, frontage: null, frontDoorAt: null }, idPrefix);
    const summary = `Matched the photo: ${result.matched.join(", ")}.`;
    return {
      ok: true,
      kind: "change",
      document: result.document,
      appearance: result.appearance,
      summary,
      roomIds: [],
      data: result.skipped.length ? { notMatched: result.skipped } : undefined,
    };
  },
});

export const lookTools: AgentTool[] = [setHouseLook, matchPhotoTool];
