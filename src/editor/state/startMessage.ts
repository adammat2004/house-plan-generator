import { z } from "zod";
import { agentPhotoSchema, type AgentPhoto } from "@/domain/agent/request";

/**
 * What someone typed (and the photo they added) on Home before the project
 * existed. Home saves it under the new project's id; the editor takes it once
 * the project is open and sends it as the chat's first message. It lives in
 * sessionStorage, so it never outlasts the tab and a reload doesn't resend it.
 */
export interface StartMessage {
  /** What they typed, to send to the assistant; absent when only a photo was added and it's already matched. */
  text?: string;
  /** A photo for the assistant to match (when Home couldn't read it itself). */
  photo?: AgentPhoto;
  /** A photo Home already read and matched: what was matched and what wasn't, to show as the chat's opening. */
  matchedPhoto?: { photo?: AgentPhoto; summary: string; matched: string[]; skipped: string[] };
  /** What the rooms were made from when the AI couldn't read the description, to tell them. */
  note?: string;
}

/** What the chat is asked when only a photo was added. */
export const PHOTO_ONLY_REQUEST = "Make the outside of my house look like the one in this photo.";

/** The same for a photo of the inside of a room. */
export const ROOM_PHOTO_REQUEST = "Build the room in this photo in my house.";

const key = (projectId: string) => `start-message:${projectId}`;

const matchedPhotoSchema = z.object({
  /** Dropped when storage is too small for it; the match still shows. */
  photo: agentPhotoSchema.optional(),
  summary: z.string().max(600),
  matched: z.array(z.string().max(300)).max(30),
  skipped: z.array(z.string().max(300)).max(30),
});

/** Saves the message for the project. A photo too large for storage is dropped rather than losing the words. */
export function saveStartMessage(projectId: string, message: StartMessage): void {
  try {
    sessionStorage.setItem(key(projectId), JSON.stringify(message));
  } catch {
    try {
      // Without the photos, which are what's large.
      const { text, matchedPhoto, note } = message;
      sessionStorage.setItem(key(projectId), JSON.stringify({ ...(text ? { text } : {}), ...(note ? { note } : {}), ...(matchedPhoto ? { matchedPhoto: { ...matchedPhoto, photo: undefined } } : {}) }));
    } catch {
      // Storage blocked: the project still opens, without its first message.
    }
  }
}

/** The project's waiting message, removed as it's read so it's sent once. */
export function takeStartMessage(projectId: string): StartMessage | null {
  let raw: string | null = null;
  try {
    raw = sessionStorage.getItem(key(projectId));
    sessionStorage.removeItem(key(projectId));
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as { text?: unknown; photo?: unknown; matchedPhoto?: unknown; note?: unknown };
    const text = typeof value.text === "string" && value.text.trim() ? value.text : undefined;
    const photo = agentPhotoSchema.safeParse(value.photo);
    const matched = matchedPhotoSchema.safeParse(value.matchedPhoto);
    if (!text && !matched.success) return null;
    const note = typeof value.note === "string" && value.note.trim() ? value.note : undefined;
    return { ...(text ? { text } : {}), ...(note ? { note } : {}), ...(photo.success ? { photo: photo.data } : {}), ...(matched.success ? { matchedPhoto: matched.data } : {}) };
  } catch {
    return null;
  }
}
