import { BRIEF_PRESETS } from "@/domain/brief/rooms";
import { DEFAULT_BRIEF, normaliseBrief, withPicks, type HouseBrief, type HouseShape } from "@/domain/brief/schema";
import type { ProjectDocument } from "@/domain/project/schema";

/** The rooms a new rooms-first project starts with: a typical three-bed family home, any shape of house. */
export const STARTING_BRIEF: HouseBrief = { ...withPicks(DEFAULT_BRIEF, BRIEF_PRESETS.find((p) => p.id === "family-3")!.picks), houseShape: "any" };

/** How big a house started from its outside is: the rooms put in it, which are there to be changed later. Where those don't go in the shape, the next ones about that size do. */
export const HOUSE_SIZES = [
  { id: "small", label: "Small", rooms: ["starter", "work-from-home", "bungalow"] },
  { id: "medium", label: "Medium", rooms: ["family-3", "bungalow", "work-from-home"] },
  { id: "large", label: "Large", rooms: ["family-4", "family-3"] },
] as const;

/** A house started from its outside: its shape, size and storeys, with the rooms left for later. */
export interface OutsideStart {
  shape: Exclude<HouseShape, "any">;
  size: (typeof HOUSE_SIZES)[number]["id"];
  storeys: 1 | 2;
}

/** Ordinary rooms for a house of that shape and size, likeliest first. */
export function outsideBriefs({ shape, size, storeys }: OutsideStart): HouseBrief[] {
  return HOUSE_SIZES.find((s) => s.id === size)!.rooms.map((rooms) => ({ ...withPicks(DEFAULT_BRIEF, BRIEF_PRESETS.find((p) => p.id === rooms)!.picks), houseShape: shape, storeys }));
}

/** The name a project started from Home gets until someone renames it. */
export const DRAFT_NAME = "My house";

const same = (a: HouseBrief, b: HouseBrief) => JSON.stringify(normaliseBrief(a)) === JSON.stringify(normaliseBrief(b));

/**
 * A rooms-first project nobody has done anything with yet: still the
 * starting rooms, no layouts, nothing else in it. "Start designing" reopens
 * one of these instead of making another, and lists don't show them.
 */
export function isUntouchedDraft(project: ProjectDocument): boolean {
  return (
    project.sizing?.footprint === "auto" &&
    project.plans.length === 1 &&
    project.plans.every((p) => p.origin.kind !== "generated") &&
    project.name === DRAFT_NAME &&
    same(project.brief, STARTING_BRIEF)
  );
}
