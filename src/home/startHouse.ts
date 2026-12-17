"use client";

import type { AgentPhoto } from "@/domain/agent/request";
import { houseBriefSchema, type HouseBrief } from "@/domain/brief/schema";
import { projectFromRooms } from "@/domain/project/fromRooms";
import { applyExteriorPreset, EXTERIOR_PRESETS, type ExteriorPresetId } from "@/domain/project/exterior";
import { NEW_PROJECT_APPEARANCE, type ProjectDocument } from "@/domain/project/schema";
import { saveStartMessage } from "@/editor/state/startMessage";
import { newDocumentId, newIdPrefix } from "@/editor/state/ids";
import { browserLibrary } from "@/persistence/browserLibrary";
import { DRAFT_NAME, STARTING_BRIEF } from "./drafts";
import { refreshLibrary } from "./library";

/**
 * Home's way in: a house to look at straight away. Whatever was typed or
 * picked becomes a project with its layouts made, opened on the Exterior tab;
 * the words and photo go to the chat as its first message, so the assistant
 * dresses the outside to match.
 */

/** Layouts made for a house started on Home: the first opens, the rest wait in Plan › Layouts. */
const LAYOUTS = 5;

/** What the chat is asked when only a photo was added. */
export const PHOTO_ONLY_REQUEST = "Make the outside of my house look like the one in this photo.";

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

/** The project for a Home start, before it's saved: pure apart from ids and time, so it can be tested. */
export function homeProject(start: Pick<HomeStart, "preset">, brief: HouseBrief, ids: { id: string; idPrefix: string; now: string }): ProjectDocument {
  const name = start.preset ? `${EXTERIOR_PRESETS[start.preset].label} house` : DRAFT_NAME;
  const made = projectFromRooms(brief, { ...ids, name, count: LAYOUTS });
  if (!made.ok) throw new Error(made.message);
  const appearance = start.preset ? applyExteriorPreset(NEW_PROJECT_APPEARANCE, start.preset) : NEW_PROJECT_APPEARANCE;
  return { ...made.project, appearance };
}

/** Saves a new house for the Home start and returns its id; the editor opens it with `editorHref(id, "exterior")`. Throws with a readable message. */
export async function createHouseFromHome(start: HomeStart): Promise<string> {
  const text = start.text?.trim() ?? "";
  const brief = (text.length >= 3 && (await briefFromText(text))) || STARTING_BRIEF;
  const project = homeProject(start, brief, { id: newDocumentId(), idPrefix: newIdPrefix(), now: new Date().toISOString() });
  await browserLibrary().create(project);
  void refreshLibrary();
  if (text || start.photo) saveStartMessage(project.id, { text: text || PHOTO_ONLY_REQUEST, ...(start.photo ? { photo: start.photo } : {}) });
  return project.id;
}
