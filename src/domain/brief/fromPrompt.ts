import { z } from "zod";
import { targetAreaFit } from "../design/program";
import { cleanPicks, picksFromCounts, pickedSuites, type RoomPick, type RoomPicks } from "./rooms";
import { BRIEF_LIMITS, BRIEF_SPACES, DEFAULT_BRIEF, HOUSE_SHAPES, normaliseBrief, PREFERENCE_IDS, ROOM_SIZES, SIZED_ROOMS, withPicks, type BriefSpace, type HouseBrief, type HouseShape, type PreferenceId } from "./schema";

/**
 * Describe-your-home: the words a person writes become a house brief. The
 * model fills this fixed reply; clamping and the brief itself are made here,
 * so a bad answer can't produce an invalid brief, and geometry stays with the planners.
 */

export const PROMPT_MAX_LENGTH = 1000;

export const promptRequestSchema = z.object({ text: z.string().trim().min(3).max(PROMPT_MAX_LENGTH) });
export type PromptRequest = z.infer<typeof promptRequestSchema>;

/** Rooms beyond the usual ones that a description can ask for. */
export const EXTRA_ROOMS = ["dressing_room", "pantry", "library", "playroom", "gym", "pool", "spa", "cinema", "games_room", "wine_cellar"] as const satisfies readonly RoomPick[];

export const promptReplySchema = z.object({
  /** One or two plain sentences on what was understood. */
  reply: z.string(),
  bedrooms: z.number().int().nullable(),
  bathrooms: z.number().int().nullable(),
  spaces: z.array(z.enum(BRIEF_SPACES)),
  /** Rooms such as a gym, an indoor pool or a library, with how many. */
  extraRooms: z.array(z.object({ room: z.enum(EXTRA_ROOMS), count: z.number().int() })).optional(),
  /** Bathrooms that open off a bedroom, when said. */
  ensuites: z.number().int().nullable().optional(),
  /** Whether it has a basement, which is where the pool, gym, cinema and the like then go. */
  basement: z.boolean().nullable().optional(),
  /** Cars the garage takes; null without a garage, or when not said. */
  garageCars: z.number().int().nullable(),
  preferences: z.array(z.enum(PREFERENCE_IDS)),
  roomSizes: z.object({ living: z.enum(ROOM_SIZES).nullable(), kitchen: z.enum(ROOM_SIZES).nullable(), bedrooms: z.enum(ROOM_SIZES).nullable() }),
  houseShape: z.enum(HOUSE_SHAPES).nullable(),
  storeys: z.number().int().nullable(),
  /** Whole-house floor area in m², converted from square feet if needed. */
  targetArea: z.number().nullable(),
  /** Parts of the request the brief can't express, quoted briefly. */
  unclear: z.array(z.string()),
});
export type PromptReply = z.infer<typeof promptReplySchema>;

export interface PromptBrief {
  brief: HouseBrief;
  /** What the assistant understood. */
  reply: string;
  /** Things asked for that the brief can't hold, or that were adjusted. */
  notes: string[];
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(n)));

/** The brief a reply describes: counts clamped to the limits, a kitchen and living space kept unless asked otherwise, a target area only when it's a sensible house. */
export function briefFromPromptReply(reply: PromptReply): PromptBrief {
  const notes = [...reply.unclear.map((u) => `Not in the brief: ${u}`)];
  const bedrooms = clamp(reply.bedrooms ?? DEFAULT_BRIEF.bedrooms, 0, BRIEF_LIMITS.maxBedrooms);
  const bathrooms = clamp(reply.bathrooms ?? DEFAULT_BRIEF.bathrooms, 0, BRIEF_LIMITS.maxBathrooms);
  if (reply.bedrooms !== null && reply.bedrooms > BRIEF_LIMITS.maxBedrooms) notes.push(`The brief holds up to ${BRIEF_LIMITS.maxBedrooms} bedrooms, so that's what it has.`);
  const listed = reply.spaces.length ? reply.spaces : DEFAULT_BRIEF.requiredSpaces;
  const cars = reply.garageCars ?? 0;
  const spaces = cars > 0 && !listed.includes("garage") ? [...listed, "garage" as const] : listed;
  if (cars > 2) notes.push(`A garage here takes two cars at most, so that's what it has, not ${cars}.`);
  const preferences = reply.preferences;
  const roomSizes = Object.fromEntries(SIZED_ROOMS.flatMap((g) => (reply.roomSizes[g] ? [[g, reply.roomSizes[g]]] : [])));
  let storeys: 1 | 2 | 3 | undefined;
  if (reply.storeys !== null) {
    if (reply.storeys > 3) notes.push("More than three storeys can't be planned yet; the brief is for three.");
    storeys = reply.storeys >= 3 ? 3 : reply.storeys === 2 ? 2 : 1;
  }
  if (reply.storeys === null && bedrooms >= TWO_FLOORS_FROM) {
    storeys = 2;
    notes.push("You didn't say how many floors, so this house has two. Change it here if you'd like another number.");
  }
  let targetArea: number | undefined;
  if (reply.targetArea !== null) {
    const rounded = Math.round(reply.targetArea);
    if (rounded >= BRIEF_LIMITS.minTargetArea && rounded <= BRIEF_LIMITS.maxTargetArea) targetArea = rounded;
    else notes.push(`A target of ${rounded} m² isn't something the planner can size a house to (${BRIEF_LIMITS.minTargetArea} to ${BRIEF_LIMITS.maxTargetArea} m²), so it was left out.`);
  }
  const brief = briefFromFields({ bedrooms, bathrooms, spaces, ...(cars > 1 ? { doubleGarage: true } : {}), preferences, roomSizes, houseShape: reply.houseShape ?? "any", storeys, targetArea, ...(reply.extraRooms?.length ? { extras: Object.fromEntries(reply.extraRooms.map((r) => [r.room, r.count])) } : {}), ...(reply.ensuites ? { ensuites: reply.ensuites } : {}), ...(reply.basement ? { basement: true } : {}) });
  const fit = targetAreaFit(brief);
  if (fit && !fit.met) notes.push(fit.message);
  return { brief, reply: reply.reply, notes };
}

/** From this many bedrooms on, one floor makes a very long house, so it isn't what you get without asking. */
const TWO_FLOORS_FROM = 6;

/** The fields a person edits after the description is read. */
export interface BriefFields {
  bedrooms: number;
  bathrooms: number;
  spaces: readonly BriefSpace[];
  /** The garage, when there is one, takes two cars. */
  doubleGarage?: boolean;
  preferences: readonly PreferenceId[];
  roomSizes?: HouseBrief["roomSizes"];
  houseShape: HouseShape;
  storeys?: 1 | 2 | 3;
  targetArea?: number;
  /** Rooms beyond the usual ones: a gym, a pool, a library. */
  extras?: RoomPicks;
  /** Bedrooms with a bathroom of their own; one, or all of them in a big house with the bathrooms for it, when absent. */
  ensuites?: number;
  basement?: boolean;
}

/** The rooms-first brief for those fields: rooms picked to match the counts, an office added for a home-office preference. */
export function briefFromFields(f: BriefFields): HouseBrief {
  const wantsOpenPlan = f.preferences.includes("open_plan") && !f.preferences.includes("separate_living_room");
  const spaces = f.preferences.includes("home_office") && !f.spaces.includes("office") ? [...f.spaces, "office" as const] : [...f.spaces];
  const base: HouseBrief = {
    ...DEFAULT_BRIEF,
    bedrooms: f.bedrooms,
    bathrooms: f.bathrooms,
    requiredSpaces: spaces,
    preferences: [...f.preferences],
    ...(f.roomSizes && Object.keys(f.roomSizes).length ? { roomSizes: f.roomSizes } : {}),
    houseShape: f.houseShape,
    ...(f.storeys ? { storeys: f.storeys } : {}),
    ...(f.targetArea ? { targetArea: f.targetArea } : {}),
    ...(f.basement ? { basement: true } : {}),
  };
  const picks = picksFromCounts(f.bedrooms, f.bathrooms, spaces, wantsOpenPlan);
  const suites = pickedSuites(picks);
  const ensuites = Math.min(f.ensuites ?? (f.bedrooms >= 5 && f.bathrooms >= f.bedrooms ? f.bedrooms : 0), suites, f.bathrooms);
  if (ensuites > 1) {
    const rest = f.bathrooms - ensuites;
    // Bedrooms without an ensuite need a bathroom first; a WC downstairs otherwise.
    const wc = rest > 1 || (rest === 1 && ensuites >= f.bedrooms) ? 1 : 0;
    Object.assign(picks, { ensuite: ensuites, wc, family_bathroom: rest - wc });
  }
  for (const id of EXTRA_ROOMS) if (f.extras?.[id]) picks[id] = f.extras[id];
  if (f.doubleGarage && picks.garage) {
    delete picks.garage;
    picks.double_garage = 1;
  }
  return normaliseBrief(withPicks(base, cleanPicks(picks)));
}

/** The fields a brief holds, for showing and editing. */
export function fieldsOfBrief(brief: HouseBrief): BriefFields {
  return {
    bedrooms: brief.bedrooms,
    bathrooms: brief.bathrooms,
    spaces: brief.requiredSpaces,
    ...(brief.rooms?.double_garage ? { doubleGarage: true } : {}),
    preferences: brief.preferences,
    ...(brief.roomSizes ? { roomSizes: brief.roomSizes } : {}),
    houseShape: brief.houseShape ?? "rectangle",
    ...(brief.storeys ? { storeys: brief.storeys } : {}),
    ...(brief.targetArea ? { targetArea: brief.targetArea } : {}),
    ...(EXTRA_ROOMS.some((id) => brief.rooms?.[id]) ? { extras: Object.fromEntries(EXTRA_ROOMS.flatMap((id) => (brief.rooms?.[id] ? [[id, brief.rooms[id]]] : []))) } : {}),
    ...((brief.rooms?.ensuite ?? 0) > 1 ? { ensuites: brief.rooms!.ensuite } : {}),
    ...(brief.basement ? { basement: true } : {}),
  };
}
