import { z } from "zod";
import { EAVES, EXTERIOR_FINISH_LABEL, EXTERIOR_FINISHES, GABLE_FACINGS, ROOF_PROFILE_LABEL, ROOF_PROFILES, takesWallColour, TRIM_LABEL, TRIMS, WALL_COLOURS } from "../exterior/catalog";
import { EXTERIOR_PRESET_IDS, EXTERIOR_PRESETS, setExteriorAppearance, type ExteriorChange } from "../project/exterior";
import { DOOR_COLOURS, EXTERIOR_STYLES, FRAME_FINISHES, ROOF_FINISHES, ROOF_FINISHES_FOR, ROOF_FORMS } from "../project/schema";
import { restyleHouse } from "./houseStyle";
import { matchPhoto, photoReadingSchema } from "./photoMatch";
import { inWords } from "../words";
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
    "Change the house-wide look: the roof's shape (hipped, gabled, flat), covering and pitch, which way a gabled roof's gable ends face (front: the main gable faces the street; sides: the ridge runs along the street), the overall wall finish and colour (walls with a finish of their own keep it), window frame colour, front door colour, or a whole style preset. Give only what should change. Walls can also be limestone, charred_timber (black boards), metal, concrete, half_timbered (dark oak frame with painted panels), plaster_posts (Japanese plaster between slim posts) and logs. A preset also builds what its style needs, where it fits: a portico, veranda, balcony, dormers, chimneys, window style, stone under timber. It replaces what the last preset built and leaves what the user added.",
  input: z.object({
    preset: z.enum(EXTERIOR_PRESET_IDS).optional().describe("Apply a whole style first; other fields then adjust it."),
    roofForm: z.enum(ROOF_FORMS).optional(),
    roof: z.enum(ROOF_FINISHES).optional().describe("membrane and living (planted sedum) only lie flat; slate, tile, shingle and thatch only on a pitched roof; zinc and copper on either."),
    roofPitchDegrees: z.number().min(15).max(55).optional().describe("Hipped 20-45, gabled 20-50."),
    roofProfile: z.enum([...ROOF_PROFILES, "plain"]).optional().describe("On a hipped roof only. mansard: steep sides with a shallow roof on top, as on a French château; gablet: small gables over the hips, as on a Japanese roof."),
    eaves: z.enum([...EAVES, "usual"]).optional().describe("How far the roof stands out past the walls. deep on a flat roof makes it a floating slab with no parapet."),
    trim: z.enum([...TRIMS, "none"]).optional().describe("classical: stone corners, bands, a cornice, and a balustrade on a flat roof; rafters: rafter and beam ends showing under the eaves."),
    gables: z.enum([...GABLE_FACINGS, "auto"]).optional().describe("auto puts the gable ends on the shorter sides."),
    walls: z.enum(EXTERIOR_FINISHES).optional(),
    wallColour: z.enum(WALL_COLOURS).optional().describe("Only for white_render, dark_render, painted_brick, weatherboard, half_timbered and plaster_posts."),
    frames: z.enum(FRAME_FINISHES).optional(),
    frontDoor: z.enum(DOOR_COLOURS).optional(),
    style: z.enum(EXTERIOR_STYLES).optional().describe("The architectural style AI photos are drawn in."),
  }),
  run({ document, appearance, idPrefix }, input) {
    if (Object.values(input).every((v) => v === undefined)) return fail("invalid", "Say what to change.");
    const finish = input.walls ?? (input.preset ? undefined : appearance.exterior);
    if (input.wallColour && finish && !takesWallColour(finish)) return fail("invalid", `${EXTERIOR_FINISH_LABEL[finish]} keeps its own colour; only render, painted brick, weatherboard and plaster take one.`);
    const form = input.roofForm ?? appearance.roofForm ?? "flat";
    if (input.roof && !input.preset && !ROOF_FINISHES_FOR[form].includes(input.roof)) return fail("invalid", `A ${form} roof can't be covered in ${input.roof}. It takes ${ROOF_FINISHES_FOR[form].join(", ")}.`);
    const styled = input.preset ? restyleHouse(document, appearance, input.preset, idPrefix) : { document, appearance, built: [] };
    let look = styled.appearance;
    if (input.roofProfile && input.roofProfile !== "plain" && (input.roofForm ?? look.roofForm) !== "hipped") return fail("invalid", "Only a hipped roof can be a mansard or have gables over its hips. Set roofForm to hipped as well.");
    const change: ExteriorChange = {
      ...(input.roofForm ? { roofForm: input.roofForm } : {}),
      ...(input.roof ? { roof: input.roof } : {}),
      ...(input.roofPitchDegrees !== undefined ? { roofPitch: input.roofPitchDegrees } : {}),
      ...(input.gables ? { gableFacing: input.gables === "auto" ? undefined : input.gables } : {}),
      ...(input.roofProfile ? { roofProfile: input.roofProfile === "plain" ? undefined : input.roofProfile } : {}),
      ...(input.eaves ? { eaves: input.eaves === "usual" ? undefined : input.eaves } : {}),
      ...(input.trim ? { trim: input.trim === "none" ? undefined : input.trim } : {}),
      ...(input.walls ? { exterior: input.walls } : {}),
      ...(input.wallColour ? { wallColour: input.wallColour } : {}),
      ...(input.frames ? { frames: input.frames } : {}),
      ...(input.frontDoor ? { doorColour: input.frontDoor } : {}),
      ...(input.style ? { exteriorStyle: input.style } : {}),
    };
    look = setExteriorAppearance(look, change);
    const parts = [
      input.preset ? `the “${EXTERIOR_PRESETS[input.preset].label}” style${styled.built.length ? ` (with ${inWords(styled.built)})` : ""}` : "",
      input.roofForm || input.roof || input.roofPitchDegrees !== undefined ? `a ${look.roofPitch ? `${look.roofPitch}° ` : ""}${look.roofForm ?? "flat"} ${words(look.roof)} roof` : "",
      input.roofProfile ? (input.roofProfile === "plain" ? "plain hips" : `a ${ROOF_PROFILE_LABEL[input.roofProfile].toLowerCase()} roof`) : "",
      input.eaves ? `${input.eaves} eaves` : "",
      input.trim ? (input.trim === "none" ? "no trimmings" : TRIM_LABEL[input.trim].toLowerCase()) : "",
      input.gables ? (input.gables === "front" ? "the gable facing the street" : input.gables === "sides" ? "the gables at the sides" : "the gables on the shorter sides") : "",
      input.walls || input.wallColour ? `${look.wallColour ? `${words(look.wallColour)} ` : ""}${EXTERIOR_FINISH_LABEL[look.exterior].toLowerCase()} walls` : "",
      input.frames ? `${input.frames} frames` : "",
      input.frontDoor ? `a ${input.frontDoor} front door` : "",
      input.style ? `a ${words(input.style)} style for photos` : "",
    ].filter(Boolean);
    return { ok: true, kind: "change", document: styled.document, appearance: look, summary: `Gave the house ${parts.join(", ")}.`, roomIds: [] };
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
