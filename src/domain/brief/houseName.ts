import { bedroomsInWords, storeysInWords } from "./fromWords";

/** What a house is called from how it was described: "6-bed modern farmhouse". */

const STYLES =
  "modern|contemporary|neoclassical|neo-classical|prairie|mid-century|moroccan|balinese|swiss|southern|ski|traditional|classic|minimalist|minimal|rustic|coastal|scandinavian|scandi|nordic|mediterranean|georgian|victorian|edwardian|tudor|craftsman|colonial|industrial|country|alpine|japanese|irish|english|french|spanish|tropical|luxury|cosy|cozy|compact|tiny|eco|passive|energy-efficient";
const LOOKS = `${STYLES}|small|large|big|stone|brick|red-brick|timber|wooden|log|white|black|thatched|dormer|split-level|detached|semi-detached|family|holiday|beach|lake|forest|courtyard|a-frame`;
/** Styles written with a capital. */
const PROPER = /^(moroccan|balinese|swiss|scandinavian|nordic|mediterranean|georgian|victorian|edwardian|tudor|alpine|japanese|irish|english|french|spanish)$/;
const KINDS = "farmhouse|bungalow|cottage|barn conversion|barndominium|barn|villa|château|chateau|cabin|townhouse|town house|chalet|lodge|mansion|manor|cape cod|ranch|duplex|house|home";

/** The longest a shortened description runs. */
const LONGEST = 40;
const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** `beds` is how many bedrooms the house has, when that's known better than from the words. Null when there's nothing to go on. */
export function houseName(description: string, beds?: number): string | null {
  const text = description.replace(/\s+/g, " ").trim();
  if (!text) return null;
  const kinds = [...text.matchAll(new RegExp(`((?:\\b(?:${LOOKS})[\\s,]+(?:and\\s+)?)*)\\b(${KINDS})\\b`, "gi"))];
  // "A house like a cottage" is a cottage.
  const kind = kinds.find((k) => !/^(house|home)$/i.test(k[2])) ?? kinds.find((k) => k[1].trim()) ?? kinds[0];
  let looks: string[] = kind ? (kind[1].match(new RegExp(`\\b(?:${LOOKS})\\b`, "gi")) ?? []) : [];
  if (!looks.length) looks = (text.match(new RegExp(`\\b(?:${STYLES})\\b`, "gi")) ?? []).slice(0, 1);
  const said = bedroomsInWords(text);
  const count = beds ?? said;
  const storeys = storeysInWords(text);
  const tall = !looks.length && storeys && storeys > 1 ? [`${["", "", "two", "three"][storeys] ?? storeys}-storey`] : [];
  const known = said !== null || looks.length > 0 || tall.length > 0 || (kind && !/^(house|home)$/i.test(kind[2]));
  if (known) {
    const words = [...looks.slice(0, 2), ...tall].map((w) => w.toLowerCase()).map((w) => (PROPER.test(w) ? sentence(w) : w));
    return sentence([...(count ? [`${count}-bed`] : []), ...words, (kind?.[2] ?? "house").toLowerCase()].join(" "));
  }
  // Nothing recognised: their own words, shortened.
  const own = text.replace(/[.!?\n].*$/, "").replace(/^(?:please\s+)?(?:(?:i|we)(?:'d| would)? (?:want|like|need|love)|(?:design|build|make|draw|give)(?: me| us)?)\s+/i, "").replace(/^(?:an?|the)\s+/i, "").trim();
  if (!own || /^(house|home)$/i.test(own)) return null;
  return sentence(own.length > LONGEST ? `${own.slice(0, LONGEST).replace(/\s+\S*$/, "").replace(/(?:[\s,]+(?:the|an?|of|near|with|and|in|by|for|to|on|at))+$/i, "")}…` : own);
}

/** The name, numbered when another project has it already. */
export function freeName(name: string, taken: readonly string[]): string {
  const used = new Set(taken.map((t) => t.toLowerCase()));
  if (!used.has(name.toLowerCase())) return name;
  let n = 2;
  while (used.has(`${name} ${n}`.toLowerCase())) n++;
  return `${name} ${n}`;
}
