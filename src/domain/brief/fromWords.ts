import { targetAreaFit } from "../design/program";
import { briefFromFields } from "./fromPrompt";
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

  const beds = bedroomsInWords(text);
  const bedrooms = Math.min(beds ?? DEFAULT_BRIEF.bedrooms, BRIEF_LIMITS.maxBedrooms);
  if (beds !== null) understood.push(several(bedrooms, "bedroom"));

  const baths = count(text, "bath(?:room)?s?", COUNTS);
  const bathrooms = Math.min(baths ?? (bedrooms <= 1 ? 1 : bedrooms <= 4 ? 2 : 3), BRIEF_LIMITS.maxBathrooms);
  if (baths !== null) understood.push(several(bathrooms, "bathroom"));

  const floors = storeysInWords(text);
  const storeys = floors === null ? undefined : floors >= 2 ? 2 : 1;
  if (storeys) understood.push(storeys === 2 ? "two storeys" : "one storey");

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
  const brief = briefFromFields({ bedrooms, bathrooms, spaces, preferences, houseShape, storeys, targetArea });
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
