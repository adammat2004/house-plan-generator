import { targetAreaFit } from "../design/program";
import { briefFromFields, type EXTRA_ROOMS } from "./fromPrompt";
import type { RoomPicks } from "./rooms";
import { BRIEF_LIMITS, DEFAULT_BRIEF, type BriefSpace, type HouseBrief, type HouseShape, type PreferenceId } from "./schema";

/**
 * The basics of a described house read without the AI: how many bedrooms,
 * bathrooms and storeys, its shape and size, and the extra rooms named. Used
 * when the AI can't be asked, so "a six bed two storey house" still opens as
 * one. Anything it doesn't know, it leaves out; it never guesses at meaning.
 */

const NUMBERS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const NUMBER = `\\d{1,2}|${NUMBERS.slice(1).join("|")}|single|double`;
const toNumber = (word: string): number => {
  const w = word.toLowerCase();
  if (w === "single") return 1;
  if (w === "double") return 2;
  const i = NUMBERS.indexOf(w);
  return i >= 0 ? i : Number(w);
};

/** The biggest count given for a thing: "5 beds, one bedroom downstairs" has five. */
function count(text: string, thing: string, number = NUMBER): number | null {
  const found = [...text.matchAll(new RegExp(`\\b(${number})[\\s-]+(?:(?:good|large|big|small|double|single)[\\s-]+)?(?:${thing})\\b|\\b(\\d{1,2})(?:${thing})\\b`, "gi"))].map((m) => toNumber(m[1] ?? m[2]));
  return found.length ? Math.max(...found) : null;
}

const COUNTS = `\\d{1,2}|${NUMBERS.slice(1).join("|")}`;

export const bedroomsInWords = (text: string) => count(text, "bed(?:room)?s?|bedders?", COUNTS);

/** Storeys as described, however many; a bungalow has one. */
export function storeysInWords(text: string): number | null {
  const given = count(text, "stor(?:ey|y|eys|ies)(?:ed)?|floors?|levels?");
  if (given !== null) return given;
  if (/\bbungalow\b/i.test(text)) return 1;
  return /\b(upstairs|upper floor|first floor)\b/i.test(text) ? 2 : null;
}

const SPACES: Array<[BriefSpace, RegExp, string]> = [
  ["dining", /\bdining\b/i, "a dining space"],
  ["office", /\b(office|study|work(?:ing)? from home)\b/i, "an office"],
  ["utility", /\b(utility|laundry)\b/i, "a utility room"],
  ["garage", /\bgarage\b/i, "a garage"],
];

/** Rooms beyond the usual ones, by the words for them. */
const EXTRAS: Array<[(typeof EXTRA_ROOMS)[number], RegExp, string]> = [
  // A pool table is a games room, and a pool in the garden isn't a room.
  ["pool", /\b(?:indoor|basement|swimming|lap|heated)[\s-]+(?:swimming[\s-]+)?pool\b(?! table)|\bpool room\b|\bpool\b(?! table)(?=[^.]*\b(?:basement|inside|indoors?)\b)/i, "an indoor pool"],
  ["gym", /\b(gym|gymnasium|fitness room|workout room)\b/i, "a gym"],
  ["spa", /\b(spa|sauna|steam room)\b/i, "a spa"],
  ["cinema", /\b(cinema|home theat(?:re|er)|movie room|media room|screening room)\b/i, "a cinema"],
  ["games_room", /\b(games? room|pool table|billiards?|snooker|home bar)\b/i, "a games room"],
  ["wine_cellar", /\bwine (?:cellar|room|store)\b/i, "a wine cellar"],
  ["library", /\blibrary\b/i, "a library"],
  ["playroom", /\bplay\s?room\b/i, "a playroom"],
  ["pantry", /\b(pantry|larder)\b/i, "a pantry"],
  ["dressing_room", /\b(dressing room|walk[\s-]?in (?:wardrobe|closet))s?\b/i, "a dressing room"],
];

const OUTDOOR_POOL = /\b(?:outdoor|outside|garden|infinity)[\s-]+(?:swimming[\s-]+)?pool\b|\bpool (?:in|at|outside) the (?:garden|back|rear|yard)\b/i;

export interface WordsBrief {
  brief: HouseBrief;
  /** What was picked out, in words: "6 bedrooms", "two storeys". */
  understood: string[];
}

/** Null when nothing about the rooms could be picked out. */
export function briefFromWords(description: string): WordsBrief | null {
  // "No garage" isn't a garage.
  const text = description.replace(/\b(?:no|not|without)\s+(?:an?\s+|any\s+)?[\w-]+/gi, " ");
  const understood: string[] = [];
  const several = (n: number, thing: string) => `${n} ${thing}${n === 1 ? "" : "s"}`;

  const mansion = /\b(mansion|manor|estate house|mega[\s-]?mansion)\b/i.test(text);
  const beds = bedroomsInWords(text);
  const bedrooms = Math.min(beds ?? (mansion ? 6 : DEFAULT_BRIEF.bedrooms), BRIEF_LIMITS.maxBedrooms);
  if (beds !== null) understood.push(several(bedrooms, "bedroom"));

  const baths = count(text, "bath(?:room)?s?", COUNTS);
  const bathrooms = Math.min(baths ?? (bedrooms <= 1 ? 1 : bedrooms <= 4 ? 2 : mansion ? bedrooms + 1 : 3), BRIEF_LIMITS.maxBathrooms);
  if (baths !== null) understood.push(several(bathrooms, "bathroom"));

  const floors = storeysInWords(text);
  const storeys = floors === null ? (mansion ? 2 : undefined) : floors >= 3 ? 3 : floors === 2 ? 2 : 1;
  if (mansion) understood.unshift("a mansion");
  if (floors !== null) understood.push(["", "one storey", "two storeys", "three storeys"][storeys!]);

  const basement = /\b(basement|lower ground floor|below ground|underground)\b/i.test(text);
  if (basement) understood.push("a basement");
  const extras: RoomPicks = {};
  for (const [room, words, label] of EXTRAS) {
    if (!words.test(text) || (room === "pool" && OUTDOOR_POOL.test(text))) continue;
    extras[room] = room === "dressing_room" ? Math.max(1, count(text, "dressing rooms?", COUNTS) ?? 1) : 1;
    understood.push(label);
  }
  const each = /\b(?:all|each|every)\b[^.]*\ben-?suites?\b|\ben-?suites?\b[^.]*\b(?:all|each|every)\b/i.test(text);
  if (each) understood.push("an ensuite for every bedroom");

  const letter = /\b([LTU])[\s-]?shaped?\b/i.exec(text)?.[1].toUpperCase() as "L" | "T" | "U" | undefined;
  const houseShape: HouseShape = letter ?? (/\brectang(?:le|ular)\b/i.test(text) ? "rectangle" : "any");
  if (houseShape !== "any") understood.push(letter ? `an ${letter} shape`.replace("an T", "a T").replace("an U", "a U") : "a rectangular shape");

  const named = SPACES.filter(([, words]) => words.test(text));
  understood.push(...named.filter(([space]) => space !== "dining").map(([, , label]) => label));
  const spaces = [...new Set<BriefSpace>([...DEFAULT_BRIEF.requiredSpaces, ...named.map(([space]) => space)])];

  const preferences: PreferenceId[] = [];
  if (/\bopen[\s-]?plan\b/i.test(text)) {
    preferences.push("open_plan");
    understood.push("an open-plan living space");
  }

  const area = areaInWords(text);
  const targetArea = area !== null && area >= BRIEF_LIMITS.minTargetArea && area <= BRIEF_LIMITS.maxTargetArea ? area : undefined;
  if (targetArea) understood.push(`about ${targetArea} m²`);

  if (!understood.length) return null;
  const brief = briefFromFields({ bedrooms, bathrooms: each ? Math.min(BRIEF_LIMITS.maxBathrooms, Math.max(bathrooms, bedrooms + 1)) : bathrooms, spaces: mansion ? [...new Set<BriefSpace>([...spaces, "office", "utility"])] : spaces, preferences: mansion && !preferences.length ? ["open_plan"] : preferences, houseShape, storeys, targetArea, extras, ...(each ? { ensuites: bedrooms } : {}), ...(basement ? { basement } : {}) });
  const fit = targetAreaFit(brief);
  if (targetArea && fit && !fit.met) understood[understood.length - 1] += " (as near as the rooms allow)";
  return { brief, understood };
}

/** A floor area in m², from metres or feet. */
function areaInWords(text: string): number | null {
  const found = /(\d[\d,]*(?:\.\d+)?)\s*(?:(m2|m²|sq\.?\s?m\b|sqm|square met(?:re|er)s?)|(ft2|ft²|sq\.?\s?f(?:t|eet)|sqft|square f(?:ee|oo)t))/i.exec(text);
  if (!found) return null;
  const value = Number(found[1].replace(/,/g, ""));
  return Math.round(found[2] ? value : value * 0.092903);
}
