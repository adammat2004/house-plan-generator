"use client";

import type { AgentPhoto } from "@/domain/agent/request";
import { matchPhoto, photoReadingSchema, type PhotoReading } from "@/domain/agent/photoMatch";
import { houseBriefSchema, type HouseBrief } from "@/domain/brief/schema";
import { projectFromRooms } from "@/domain/project/fromRooms";
import { applyExteriorPreset, EXTERIOR_PRESETS, type ExteriorPresetId } from "@/domain/project/exterior";
import { NEW_PROJECT_APPEARANCE, type ProjectDocument } from "@/domain/project/schema";
import { PHOTO_ONLY_REQUEST, saveStartMessage } from "@/editor/state/startMessage";
import { newDocumentId, newIdPrefix } from "@/editor/state/ids";
import { browserLibrary } from "@/persistence/browserLibrary";
import { DRAFT_NAME, STARTING_BRIEF } from "./drafts";
import { refreshLibrary } from "./library";

/**
 * Home's way in: a house to look at straight away. Whatever was typed or
 * picked becomes a project with its layouts made, opened on the Exterior tab.
 * A photo of a house is read first (roof, walls, details, floors), so the
 * house is made with its floors and opens already looking like it; the chat
 * opens on what was matched. The words go to the chat as its first message,
 * so the assistant dresses the outside to match. If the photo can't be read
 * here, it goes to the chat with the words instead.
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
}

/** The rooms read from the description by the AI, or null when it isn't set up or can't read it (the usual rooms are used). */
async function briefFromText(text: string): Promise<HouseBrief | null> {
  try {
    const response = await fetch("/api/design/brief", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }), signal: AbortSignal.timeout(25_000) });
    if (!response.ok) return null;
    const parsed = houseBriefSchema.safeParse((await response.json()).brief);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** The photo read into the exterior model, or null when the AI isn't set up, can't read it, or it isn't a house. */
async function readPhoto(photo: AgentPhoto): Promise<PhotoReading | null> {
  try {
    const response = await fetch("/api/design/house-photo", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ photo }), signal: AbortSignal.timeout(45_000) });
    if (!response.ok) return null;
    const parsed = photoReadingSchema.safeParse((await response.json()).reading);
    return parsed.success && parsed.data.isHouse ? parsed.data : null;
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

/** The project for a Home start, before it's saved: pure apart from ids and time, so it can be tested. */
export function homeProject(start: Pick<HomeStart, "preset">, brief: HouseBrief, ids: { id: string; idPrefix: string; now: string }, reading?: PhotoReading | null): { project: ProjectDocument; photo?: PhotoStart } {
  // The photo's floors win over the rooms' guess: it shows the house's form.
  const sized = {
    ...brief,
    ...(reading?.storeys === 1 || reading?.storeys === 2 ? { storeys: reading.storeys as 1 | 2 } : {}),
    ...(reading?.shape ? { houseShape: reading.shape } : {}),
  };
  const name = start.preset ? `${EXTERIOR_PRESETS[start.preset].label} house` : DRAFT_NAME;
  const made = projectFromRooms(sized, { ...ids, name, count: LAYOUTS });
  if (!made.ok) throw new Error(made.message);
  const appearance = start.preset ? applyExteriorPreset(NEW_PROJECT_APPEARANCE, start.preset) : NEW_PROJECT_APPEARANCE;
  if (!reading) return { project: { ...made.project, appearance } };
  // Every layout wears the photo's outside, so picking another keeps the look.
  const matches = made.project.plans.map((plan, i) => matchPhoto(plan.document, appearance, reading, `${ids.idPrefix}photo${i}-`));
  const plans = made.project.plans.map((plan, i) => ({ ...plan, document: matches[i].document }));
  const active = matches[Math.max(0, made.project.plans.findIndex((p) => p.id === made.project.activePlanId))];
  // Floors are matched by making the house with them, so that's not a gap.
  const skipped = active.skipped.filter((s) => !s.startsWith("the photo's house has"));
  if (reading.storeys && reading.storeys > 2) skipped.unshift(`the photo's house has ${reading.storeys} floors; houses here have at most 2`);
  return {
    project: { ...made.project, plans, appearance: active.appearance },
    photo: { summary: reading.summary.trim(), matched: [...(reading.storeys === 1 || reading.storeys === 2 ? [`${reading.storeys === 2 ? "two floors" : "one floor"}`] : []), ...active.matched], skipped },
  };
}

/** Saves a new house for the Home start and returns its id; the editor opens it with `editorHref(id, "exterior")`. Throws with a readable message. */
export async function createHouseFromHome(start: HomeStart): Promise<string> {
  const text = start.text?.trim() ?? "";
  const [fromText, reading] = await Promise.all([text.length >= 3 ? briefFromText(text) : null, start.photo ? readPhoto(start.photo) : null]);
  const brief = fromText || STARTING_BRIEF;
  const { project, photo } = homeProject(start, brief, { id: newDocumentId(), idPrefix: newIdPrefix(), now: new Date().toISOString() }, reading);
  await browserLibrary().create(project);
  void refreshLibrary();
  if (photo && start.photo) saveStartMessage(project.id, { ...(text ? { text } : {}), matchedPhoto: { ...photo, photo: start.photo } });
  else if (text || start.photo) saveStartMessage(project.id, { text: text || PHOTO_ONLY_REQUEST, ...(start.photo ? { photo: start.photo } : {}) });
  return project.id;
}
