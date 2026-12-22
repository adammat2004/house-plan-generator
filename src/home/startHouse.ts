"use client";

import type { AgentPhoto } from "@/domain/agent/request";
import { matchPhoto, photoReadingSchema, type PhotoReading } from "@/domain/agent/photoMatch";
import { runAll } from "@/domain/agent/exteriorTools";
import { frontDoorCommands, hasFrontDoor } from "@/domain/agent/frontDoor";
import { houseBriefSchema, type HouseBrief } from "@/domain/brief/schema";
import { analyzeEnvelope } from "@/domain/geometry/envelope";
import { LIMITS } from "@/domain/plan/defaults";
import type { PlanDocument } from "@/domain/plan/types";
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

/** A layout raised to a photo's floors: rooms are planned on two at most, and each floor above repeats the outside of the one below, with no rooms yet. */
function raiseTo(document: PlanDocument, floors: number, idPrefix: string): PlanDocument {
  // A one-floor document here is the project's empty shell, which stays as it is.
  const missing = document.levels.length < 2 ? 0 : floors - document.levels.length;
  if (missing <= 0) return document;
  const raised = runAll(document, Array.from({ length: missing }, () => ({ type: "addLevel" as const, lineUp: true })), idPrefix);
  return raised.ok ? raised.document : document;
}

/** The depths a wide-fronted house is tried at, m: the shallower it is, the wider its rooms make it. */
const WIDE_DEPTHS = [8, 9, 10];

const proportion = (document: PlanDocument): number => {
  const env = analyzeEnvelope(document.levels[0]);
  return env.ok ? env.info.width / env.info.depth : 1;
};

/** The layouts for a brief, opened on the one whose front is as wide or narrow as the photo's. */
function planFor(brief: HouseBrief, options: Parameters<typeof projectFromRooms>[1], reading?: PhotoReading | null): ReturnType<typeof projectFromRooms> {
  const frontage = reading?.frontage;
  let made: ReturnType<typeof projectFromRooms> | null = null;
  if (frontage === "wide") {
    for (const maxDepth of WIDE_DEPTHS) {
      const wide = projectFromRooms(brief, { ...options, plot: { maxDepth } });
      if (!wide.ok) continue;
      // The depth was only to shape the house: nobody's plot is that shallow, so it isn't kept.
      made = { ok: true, project: { ...wide.project, sizing: { footprint: "auto" } } };
      break;
    }
  }
  made ??= projectFromRooms(brief, options);
  if (!made.ok || !reading) return made;
  const plans = made.project.plans.map((p, i) => (p.origin.kind === "generated" ? { ...p, document: withFrontDoor(p.document, `${options.idPrefix}front${i}-`) } : p));
  const layouts = plans.filter((p) => p.origin.kind === "generated");
  const sign = frontage === "wide" ? 1 : frontage === "narrow" ? -1 : 0;
  // A door on the front first, then the photo's proportions; the planner's order settles the rest.
  const score = (p: (typeof layouts)[number]) => (hasFrontDoor(p.document.levels[0]) ? 100 : 0) + sign * proportion(p.document);
  const best = layouts.reduce((a, b) => (score(b) > score(a) + 1e-6 ? b : a), layouts[0]);
  return { ok: true, project: { ...made.project, plans, activePlanId: best?.id ?? made.project.activePlanId } };
}

/** The layout with a door on the street side: a photo is of a front, and a wide layout's own way in is at its end. */
function withFrontDoor(document: PlanDocument, idPrefix: string): PlanDocument {
  const made = runAll(document, frontDoorCommands(document.levels[0], `${idPrefix}door`), idPrefix);
  return made.ok ? made.document : document;
}

const FLOOR_WORDS = ["", "one floor", "two floors", "three floors"];

/** The project for a Home start, before it's saved: pure apart from ids and time, so it can be tested. */
export function homeProject(start: Pick<HomeStart, "preset">, brief: HouseBrief, ids: { id: string; idPrefix: string; now: string }, reading?: PhotoReading | null): { project: ProjectDocument; photo?: PhotoStart } {
  // The photo's floors win over the rooms' guess: it shows the house's form.
  const sized = {
    ...brief,
    ...(reading?.storeys && reading.storeys >= 1 ? { storeys: (reading.storeys === 1 ? 1 : 2) as 1 | 2 } : {}),
    ...(reading?.shape ? { houseShape: reading.shape } : {}),
  };
  const name = start.preset ? `${EXTERIOR_PRESETS[start.preset].label} house` : DRAFT_NAME;
  let made = planFor(sized, { ...ids, name, count: LAYOUTS }, reading);
  // The rooms may not go in the photo's outline: a house in another shape beats none.
  const reshaped = !made.ok && !!reading?.shape;
  if (reshaped) made = planFor({ ...sized, houseShape: brief.houseShape }, { ...ids, name, count: LAYOUTS }, reading);
  if (!made.ok) throw new Error(made.message);
  const appearance = start.preset ? applyExteriorPreset(NEW_PROJECT_APPEARANCE, start.preset) : NEW_PROJECT_APPEARANCE;
  if (!reading) return { project: { ...made.project, appearance } };
  const floors = Math.min(reading.storeys ?? 0, LIMITS.maxLevels);
  // Every layout wears the photo's outside, so picking another keeps the look.
  const matches = made.project.plans.map((plan, i) => matchPhoto(raiseTo(plan.document, floors, `${ids.idPrefix}floor${i}-`), appearance, reading, `${ids.idPrefix}photo${i}-`));
  const plans = made.project.plans.map((plan, i) => ({ ...plan, document: matches[i].document }));
  const active = matches[Math.max(0, made.project.plans.findIndex((p) => p.id === made.project.activePlanId))];
  const built = active.document.levels.length;
  // Floors are matched by making the house with them, so that's only a gap when there are too many.
  const skipped = active.skipped.filter((s) => !s.startsWith("the photo's house has"));
  if (reshaped) skipped.unshift(`the photo's ${reading.shape === "rectangle" ? "plain rectangular" : `${reading.shape}-shaped`} outline (these rooms don't fit in one)`);
  if (built > 2) skipped.unshift("rooms on the top floor (it's empty, ready to divide up)");
  if (reading.storeys && reading.storeys > built) skipped.unshift(`the photo's house has ${reading.storeys} floors; houses here have at most ${LIMITS.maxLevels}`);
  return {
    project: { ...made.project, plans, appearance: active.appearance },
    photo: { summary: reading.summary.trim(), matched: [...(floors >= 1 && FLOOR_WORDS[built] ? [FLOOR_WORDS[built]] : []), ...active.matched], skipped },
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
