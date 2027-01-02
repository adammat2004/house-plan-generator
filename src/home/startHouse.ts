"use client";

import type { AgentPhoto } from "@/domain/agent/request";
import { restyleHouse } from "@/domain/agent/houseStyle";
import { matchPhoto, photoReadingSchema, type PhotoReading } from "@/domain/agent/photoMatch";
import { briefFromWords } from "@/domain/brief/fromWords";
import { freeName, houseName } from "@/domain/brief/houseName";
import { inWords } from "@/domain/words";
import { houseBriefSchema, type HouseBrief } from "@/domain/brief/schema";
import { matchGarageRoofs } from "@/domain/design/attachedGarage";
import { addFilledFloor, isBareFloor } from "@/domain/design/fillFloor";
import { LIMITS } from "@/domain/plan/defaults";
import type { PlanDocument } from "@/domain/plan/types";
import { projectFromRooms } from "@/domain/project/fromRooms";
import { applyExteriorPreset, EXTERIOR_PRESETS, type ExteriorPresetId } from "@/domain/project/exterior";
import { NEW_PROJECT_APPEARANCE, type ProjectDocument } from "@/domain/project/schema";
import { PHOTO_ONLY_REQUEST, ROOM_PHOTO_REQUEST, saveStartMessage } from "@/editor/state/startMessage";
import { newDocumentId, newIdPrefix } from "@/editor/state/ids";
import { browserLibrary } from "@/persistence/browserLibrary";
import { DRAFT_NAME, outsideBriefs, STARTING_BRIEF, type OutsideStart } from "./drafts";
import { refreshLibrary } from "./library";
import { photoLayouts } from "./photoLayouts";

/**
 * Home's way in: a house to look at straight away. Whatever was typed or
 * picked becomes a project with its layouts made, opened on the Exterior tab.
 * A photo of a house is read first (roof, walls, details, floors), so the
 * house is made with its floors and opens already looking like it; the chat
 * opens on what was matched. The words go to the chat as its first message,
 * so the assistant dresses the outside to match. When the AI can't read the
 * words, the basics in them (bedrooms, storeys, a garage) still make the
 * house, and the chat says that's what happened. If the photo can't be read
 * here, it goes to the chat with the words instead. A photo of a room goes to
 * the chat too, with the house open on the Interior tab to build it in.
 */

/** Layouts made for a house started on Home: the first opens, the rest wait in Plan › Layouts. */
const LAYOUTS = 5;

export { PHOTO_ONLY_REQUEST };

export interface HomeStart {
  /** The house in the person's words; may be empty. */
  text?: string;
  photo?: AgentPhoto;
  /** A style card's look. */
  preset?: ExteriorPresetId;
  /** Starting from the outside alone: what shape and size it is. Rooms are put in to suit. */
  outside?: OutsideStart;
}

/** The rooms read from the description by the AI, or why not: it isn't set up here, or it couldn't read it this time. */
async function briefFromText(text: string): Promise<HouseBrief | "not-set-up" | "failed"> {
  try {
    const response = await fetch("/api/design/brief", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }), signal: AbortSignal.timeout(25_000) });
    if (!response.ok) return response.status === 503 ? "not-set-up" : "failed";
    const parsed = houseBriefSchema.safeParse((await response.json()).brief);
    return parsed.success ? parsed.data : "failed";
  } catch {
    return "failed";
  }
}

/** The rooms to go with when the AI couldn't read the description, and what to say about it. */
export function roomsWithoutAi(text: string, why: "not-set-up" | "failed"): { brief: HouseBrief; note: string } {
  const read = briefFromWords(text);
  const reason = why === "not-set-up" ? "The AI isn't set up here" : "The AI couldn't read your description this time";
  if (!read) return { brief: STARTING_BRIEF, note: `${reason}, so this is our usual house with ${STARTING_BRIEF.bedrooms} bedrooms and ${STARTING_BRIEF.bathrooms} bathrooms.` };
  return { brief: read.brief, note: `${reason}, so I only took the basics from your words: ${inWords(read.understood)}.` };
}

/** The photo read into the exterior model, "room" when it shows the inside of one, or null when the AI isn't set up, can't read it, or it's neither. */
async function readPhoto(photo: AgentPhoto): Promise<PhotoReading | "room" | null> {
  try {
    const response = await fetch("/api/design/house-photo", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ photo }), signal: AbortSignal.timeout(45_000) });
    if (!response.ok) return null;
    const parsed = photoReadingSchema.safeParse((await response.json()).reading);
    if (!parsed.success) return null;
    return parsed.data.isHouse ? parsed.data : parsed.data.isRoom ? "room" : null;
  } catch {
    return null;
  }
}

/** What matching the photo did, for the chat's first message. */
export interface PhotoStart {
  summary: string;
  matched: string[];
  skipped: string[];
}

/** A layout raised to a photo's floors: layouts are planned on two at most, and each floor above is filled in over the one below. */
function raiseTo(document: PlanDocument, floors: number, idPrefix: string): PlanDocument {
  // A one-floor document here is the project's empty shell, which stays as it is.
  const missing = document.levels.length < 2 ? 0 : floors - document.levels.length;
  if (missing <= 0) return document;
  let raised = document;
  for (let i = 0; i < missing; i++) {
    const added = addFilledFloor(raised, `${idPrefix}${i}`);
    if (!added.ok) break;
    raised = added.document;
  }
  return raised;
}

const FLOOR_WORDS = ["", "one floor", "two floors", "three floors"];

/** The project for a Home start, before it's saved: pure apart from ids and time, so it can be tested. */
export function homeProject(start: Pick<HomeStart, "preset"> & { name?: string }, brief: HouseBrief, ids: { id: string; idPrefix: string; now: string }, reading?: PhotoReading | null): { project: ProjectDocument; photo?: PhotoStart } {
  // The photo's floors win over the rooms' guess: it shows the house's form.
  const sized = {
    ...brief,
    ...(reading?.storeys && reading.storeys >= 1 ? { storeys: (reading.storeys === 1 ? 1 : 2) as 1 | 2 } : {}),
    ...(reading?.shape ? { houseShape: reading.shape } : {}),
  };
  const name = start.name ?? (start.preset ? (/(house|villa|ch[aâ]teau|mansion|manor|chalet|lodge|barn|cottage|farmhouse)$/i.test(EXTERIOR_PRESETS[start.preset].label) ? EXTERIOR_PRESETS[start.preset].label : `${EXTERIOR_PRESETS[start.preset].label} house`) : DRAFT_NAME);
  const planFor = (b: HouseBrief, options: Parameters<typeof projectFromRooms>[1]) => (reading ? photoLayouts(b, options, reading) : projectFromRooms(b, options));
  let made = planFor(sized, { ...ids, name, count: LAYOUTS });
  // The rooms may not go in the photo's outline: a house in another shape beats none.
  const reshaped = !made.ok && !!reading?.shape;
  if (reshaped) made = planFor({ ...sized, houseShape: brief.houseShape }, { ...ids, name, count: LAYOUTS });
  if (!made.ok) throw new Error(made.message);
  const appearance = start.preset ? applyExteriorPreset(NEW_PROJECT_APPEARANCE, start.preset) : NEW_PROJECT_APPEARANCE;
  if (!reading) {
    // Every layout gets what the style builds (a portico, a balcony), so picking another keeps it.
    const styled = (document: PlanDocument, i: number) => (start.preset ? restyleHouse(document, NEW_PROJECT_APPEARANCE, start.preset, `${ids.idPrefix}style${i}-`).document : document);
    return { project: { ...made.project, plans: made.project.plans.map((p, i) => ({ ...p, document: styled(matchGarageRoofs(p.document, appearance.roofForm), i) })), appearance } };
  }
  const floors = Math.min(reading.storeys ?? 0, LIMITS.maxLevels);
  // Every layout wears the photo's outside, so picking another keeps the look.
  const matches = made.project.plans.map((plan, i) => matchPhoto(raiseTo(plan.document, floors, `${ids.idPrefix}floor${i}-`), appearance, reading, `${ids.idPrefix}photo${i}-`));
  const plans = made.project.plans.map((plan, i) => ({ ...plan, document: matchGarageRoofs(matches[i].document, matches[i].appearance.roofForm) }));
  const active = matches[Math.max(0, made.project.plans.findIndex((p) => p.id === made.project.activePlanId))];
  const built = active.document.levels.length;
  // Floors are matched by making the house with them, so that's only a gap when there are too many.
  const skipped = active.skipped.filter((s) => !s.startsWith("the photo's house has"));
  if (reshaped) skipped.unshift(`the photo's ${reading.shape === "rectangle" ? "plain rectangular" : `${reading.shape}-shaped`} outline (these rooms don't fit in one)`);
  if (built > 2 && isBareFloor(active.document.levels[built - 1])) skipped.unshift("rooms on the top floor (it's empty, ready to divide up)");
  if (reading.storeys && reading.storeys > built) skipped.unshift(`the photo's house has ${reading.storeys} floors; houses here have at most ${LIMITS.maxLevels}`);
  return {
    project: { ...made.project, plans, appearance: active.appearance },
    photo: { summary: reading.summary.trim(), matched: [...(floors >= 1 && FLOOR_WORDS[built] ? [FLOOR_WORDS[built]] : []), ...active.matched], skipped },
  };
}

/**
 * The project when the AI couldn't read the words, and what to say about it.
 * The words may ask for more than can be planned; a house with less in it
 * beats none, so a second storey goes first, then everything but the usual rooms.
 */
export function homeProjectWithoutAi(start: Parameters<typeof homeProject>[0], text: string, why: "not-set-up" | "failed", ids: Parameters<typeof homeProject>[2], reading?: PhotoReading | null) {
  const { brief, note } = roomsWithoutAi(text, why);
  const tries: Array<[HouseBrief, string]> = [
    [brief, ""],
    ...(brief.storeys === 2 ? [[{ ...brief, storeys: 1 as const }, " Those rooms didn't fit on two storeys, so they're on one."] as [HouseBrief, string]] : []),
    [STARTING_BRIEF, ` Those rooms didn't fit together, so for now it has the usual ${STARTING_BRIEF.bedrooms} bedrooms.`],
  ];
  let failure: unknown;
  for (const [rooms, change] of tries) {
    try {
      return { ...homeProject(start, rooms, ids, reading), note: note + change };
    } catch (error) {
      failure ??= error;
    }
  }
  throw failure;
}

/** The project for a house started from its outside alone: the first ordinary rooms that go in that shape and size. */
export function homeProjectFromOutside(start: Parameters<typeof homeProject>[0] & { outside: OutsideStart }, ids: Parameters<typeof homeProject>[2]) {
  let failure: unknown;
  for (const brief of outsideBriefs(start.outside)) {
    try {
      return homeProject(start, brief, ids);
    } catch (error) {
      failure ??= error;
    }
  }
  throw failure;
}

/** Saves a new house for the Home start and returns its id and the tab to open it on. Throws with a readable message. */
export async function createHouseFromHome(start: HomeStart): Promise<{ id: string; tab: "exterior" | "interior" }> {
  const text = start.text?.trim() ?? "";
  const [fromText, read] = await Promise.all([text.length >= 3 ? briefFromText(text) : null, start.photo ? readPhoto(start.photo) : null]);
  const ofRoom = read === "room";
  const reading = read === "room" ? null : read;
  const described = houseName(text, typeof fromText === "string" ? undefined : fromText?.bedrooms) ?? (start.photo && !ofRoom ? "House from a photo" : null);
  const name = described ? freeName(described, (await browserLibrary().list()).map((p) => p.name)) : undefined;
  const named = { ...start, ...(name ? { name } : {}) };
  const ids = { id: newDocumentId(), idPrefix: newIdPrefix(), now: new Date().toISOString() };
  const { outside } = start;
  const made =
    typeof fromText === "string"
      ? homeProjectWithoutAi(named, text, fromText, ids, reading)
      : { ...(outside && !fromText ? homeProjectFromOutside({ ...named, outside }, ids) : homeProject(named, fromText ?? STARTING_BRIEF, ids, reading)), note: undefined };
  const { project, photo } = made;
  await browserLibrary().create(project);
  void refreshLibrary();
  const note = made.note ? { note: made.note } : {};
  if (photo && start.photo) saveStartMessage(project.id, { ...(text ? { text } : {}), ...note, matchedPhoto: { ...photo, photo: start.photo } });
  else if (text || start.photo) saveStartMessage(project.id, { text: text || (ofRoom ? ROOM_PHOTO_REQUEST : PHOTO_ONLY_REQUEST), ...note, ...(start.photo ? { photo: start.photo } : {}) });
  return { id: project.id, tab: ofRoom ? "interior" : "exterior" };
}
