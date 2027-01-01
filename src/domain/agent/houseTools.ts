import { z } from "zod";
import { ROOM_PICKS } from "../brief/rooms";
import { BRIEF_LIMITS, HOUSE_SHAPES, PREFERENCE_IDS, ROOM_SIZES } from "../brief/schema";
import { roomList } from "../design/fillFloor";
import { countRooms, type RoomCounts } from "./houseRooms";
import { groundArea, houseSize, replanHouse } from "./replanHouse";
import { planSummary } from "./summary";
import type { AgentTool, ToolOutcome } from "./types";

/** The assistant's tool for the house itself: laying all of it out again from a changed list of rooms. */

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const rooms = (c: RoomCounts) => [plural(c.bedrooms, "bedroom"), ...(c.bathrooms > c.wcs || !c.wcs ? [plural(c.bathrooms - c.wcs, "bathroom")] : []), ...(c.wcs ? [plural(c.wcs, "WC")] : [])].join(", ");
/** A change in the ground a house covers worth pointing out. */
const NOTICEABLE = 1.1;
const FLOORS = ["", "one floor", "two floors", "three floors"];

// Strict: a misnamed field ("floors") goes back to the model as an error rather than being dropped, which would plan the wrong house.
const input = z.strictObject({
  bedrooms: z.number().int().min(0).max(BRIEF_LIMITS.maxBedrooms).optional().describe("Total bedrooms in the whole house."),
  bathrooms: z.number().int().min(0).max(BRIEF_LIMITS.maxBathrooms).optional().describe("Total bathrooms, counting ensuites and WCs."),
  storeys: z.number().int().min(1).max(3).optional().describe("How many floors the whole house has, a basement not counted. 3 only when the user asked for three floors; a mansion is 2."),
  threeFloorsAskedFor: z.boolean().optional().describe("True only when the user asked for three floors in words, or said yes when you offered them."),
  basement: z.boolean().optional().describe("Whether it has a basement. The pool, gym, spa, cinema, games room and wine cellar go in it when it does. Leave out to keep things as they are."),
  rooms: z
    .partialRecord(z.enum(ROOM_PICKS), z.number().int().min(0).max(12))
    .optional()
    .describe("How many of each kind of room, only for the kinds that should change: 1 to have one, 0 to take it out. ensuite and dressing_room are counted for the whole house, at most one per double bedroom. open_plan is a kitchen, dining and living space in one. garage holds one car and double_garage two; asking for one replaces the other, and garage 0 takes either off."),
  shape: z.enum(HOUSE_SHAPES).optional().describe("Only when the user asks for a shape."),
  targetAreaM2: z.number().min(BRIEF_LIMITS.minTargetArea).max(BRIEF_LIMITS.maxTargetArea).optional().describe("Floor area of the whole house across all floors, only when the user gives one."),
  roomSizes: z.object({ living: z.enum(ROOM_SIZES).optional(), kitchen: z.enum(ROOM_SIZES).optional(), bedrooms: z.enum(ROOM_SIZES).optional() }).optional(),
  preferences: z.array(z.enum(PREFERENCE_IDS)).optional(),
  outsideMayChange: z.boolean().optional().describe("True only when the user asked for a bigger, smaller or differently shaped house, or said yes when you asked. Adding rooms isn't asking for that."),
  tightIsFine: z.boolean().optional().describe("True only when you told the user the rooms would be small or narrow inside the walls the house has, and they want that rather than a bigger house."),
  differentLayout: z.boolean().optional().describe("True when the user wants the same rooms arranged another way."),
});

const replanTool: AgentTool<typeof input> = {
  name: "replan_house",
  description:
    "Lay the whole house out again from a new list of rooms: a total number of bedrooms or bathrooms, one floor or two, open plan or separate rooms, an added study or utility room, another shape or size. Give only what should change; the other rooms stay on the list. The new rooms go inside the walls the house has: its outline, windows, outside doors and everything on the outside stay, and when the rooms don't fit it fails with outside-would-change and changes nothing. The outside is made anew only with outsideMayChange, a shape, a target area or another number of floors. Then the house's look stays, and wall finishes, window styles, porches, chimneys, dormers, balconies, bays, extensions, garages, patios, driveways, paint and room names go onto the new layout where they fit. Every room and piece of furniture is laid out afresh and gets a new id, so changes to single rooms are lost: for one room use the room tools, and for a floor on top of a house that should otherwise stay as it is use add_floor. The result says what was made, what couldn't be kept and the new ids.",
  input,
  run({ document, brief, appearance, sizing, site, idPrefix }, { targetAreaM2, storeys, threeFloorsAskedFor, differentLayout, outsideMayChange, tightIsFine, ...change }): ToolOutcome {
    const asked = Object.values(change).some((v) => v !== undefined) || targetAreaM2 !== undefined || storeys !== undefined || outsideMayChange;
    if (!asked && !differentLayout) return { ok: false, code: "invalid", message: "Say what should change about the house." };
    if (storeys === 3 && document.levels.length < 3 && !threeFloorsAskedFor) return { ok: false, code: "three-floors-unasked", message: "Nothing was changed. Three floors make a tall house with more stairs and smaller rooms, so they're only for a user who asked for them. If this one did, call again with threeFloorsAskedFor. If not, call again with storeys 2, which suits a mansion too." };
    const result = replanHouse({
      document,
      brief,
      sizing,
      ...(site ? { site } : {}),
      roofForm: appearance.roofForm,
      change: { ...change, ...(targetAreaM2 ? { targetArea: targetAreaM2 } : {}), ...(storeys ? { storeys: storeys as 1 | 2 | 3 } : {}) },
      different: differentLayout,
      outsideMayChange,
      tightIsFine,
      idPrefix,
    });
    if (!result.ok) return result;
    const before = countRooms(document);
    const { made, kept, lost, openingsChanged } = result;
    const size = houseSize(result.document);
    // The size and the areas are both of the house itself.
    const apart = Object.keys(result.document.levels[0].extensions ?? {}).length ? " without what's built on" : "";
    const short = change.bedrooms !== undefined && made.bedrooms !== change.bedrooms ? ` ${plural(change.bedrooms, "bedroom")} were asked for, but ${made.bedrooms} is what fits.` : "";
    const [was, is] = [groundArea(document), groundArea(result.document)].map(Math.round);
    const footprint = is > was * NOTICEABLE ? `The ground floor is bigger: ${is} m², from ${was} m².` : is < was / NOTICEABLE ? `The ground floor is smaller: ${is} m², from ${was} m².` : null;
    const summary = [
      `Laid the house out again: ${rooms(made)} on ${FLOORS[made.storeys]}${size ? `, ${size} outside${apart}` : ""} (it had ${rooms(before)} on ${FLOORS[document.levels.length] ?? `${document.levels.length} floors`}).${short}`,
      ...(footprint ? [footprint] : []),
      ...(openingsChanged ? [openingsChanged.length ? `The outside of the house stays as it was, apart from ${roomList(openingsChanged)}.` : "The outside of the house stays as it was."] : []),
      ...(kept.length ? [`Kept ${roomList(kept)}.`] : []),
      ...(lost.length ? [`Couldn't keep ${roomList(lost)}.`] : []),
      "The furniture is laid out afresh.",
      ...(result.tight.length ? [`Not ideal: ${result.tight.join(" ")}`] : []),
      ...result.notes.filter((n) => n.includes("is added downstairs") || n.startsWith("The front door")),
    ].join(" ");
    return {
      ok: true,
      kind: "change",
      document: result.document,
      brief: result.brief,
      summary,
      roomIds: [],
      data: { ...(lost.length ? { notKept: lost } : {}), ...(result.notes.length ? { plannerNotes: result.notes } : {}), houseNow: planSummary(result.document, result.brief).floors },
    };
  },
};

export const houseTools: AgentTool[] = [replanTool as unknown as AgentTool];
