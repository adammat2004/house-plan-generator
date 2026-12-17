import { agentPhotoSchema, type AgentPhoto } from "@/domain/agent/request";

/**
 * What someone typed (and the photo they added) on Home before the project
 * existed. Home saves it under the new project's id; the editor takes it once
 * the project is open and sends it as the chat's first message. It lives in
 * sessionStorage, so it never outlasts the tab and a reload doesn't resend it.
 */
export interface StartMessage {
  text: string;
  photo?: AgentPhoto;
}

const key = (projectId: string) => `start-message:${projectId}`;

/** Saves the message for the project. A photo too large for storage is dropped rather than losing the words. */
export function saveStartMessage(projectId: string, message: StartMessage): void {
  try {
    sessionStorage.setItem(key(projectId), JSON.stringify(message));
  } catch {
    try {
      sessionStorage.setItem(key(projectId), JSON.stringify({ text: message.text }));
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
    const value = JSON.parse(raw) as { text?: unknown; photo?: unknown };
    if (typeof value.text !== "string" || !value.text.trim()) return null;
    const photo = agentPhotoSchema.safeParse(value.photo);
    return { text: value.text, ...(photo.success ? { photo: photo.data } : {}) };
  } catch {
    return null;
  }
}
