"use client";

import type { AgentPhoto } from "@/domain/agent/request";

/** The longest side a photo is sent at: about what the model looks at anyway, and small enough to send quickly. */
const LONG_SIDE = 1568;

/**
 * A photo the person picked, shrunk and re-encoded as JPEG for the chat, with
 * a URL to preview it. Throws with a readable message for a file that isn't a
 * picture the browser can open.
 */
export async function preparePhoto(file: File): Promise<{ photo: AgentPhoto; previewUrl: string }> {
  if (!file.type.startsWith("image/")) throw new Error("That file isn't a photo. Choose a JPEG, PNG or WebP picture.");
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error("That photo couldn't be opened. Try a JPEG or PNG.");
  }
  const scale = Math.min(1, LONG_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser couldn't read the photo.");
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const previewUrl = canvas.toDataURL("image/jpeg", 0.85);
  return { photo: { mediaType: "image/jpeg", data: previewUrl.slice(previewUrl.indexOf(",") + 1) }, previewUrl };
}
