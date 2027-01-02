import type { AgentPhoto } from "@/domain/agent/request";
import { assistant, editor, editorStores } from "../../state/editor";
import { chatFolded } from "../../state/stores";
import { enterRoom } from "../workspace/inside";

/**
 * Asks the assistant with a photo attached. When it built a room from it, the
 * 3D view opens standing in that room: the plan doesn't show paint or the
 * furniture's colours, and those are what the photo was for.
 */
export async function askWithPhoto(text: string, photo?: AgentPhoto): Promise<void> {
  const before = assistant.store.getState().turns.at(-1)?.id;
  await assistant.ask(text, photo ? { photo } : {});
  const turn = assistant.store.getState().turns.at(-1);
  if (!turn || turn.id === before || turn.status !== "done") return;
  const roomId = turn.changes.find((c) => c.tool === "build_room_from_photo")?.roomIds[0];
  if (!roomId || !turn.after) return;
  const session = editorStores.session.getState();
  if (session.view3d.split) return editor.select({ kind: "room", id: roomId });
  // The answer stays in view: a chat that's open isn't folded away on going in.
  if (!chatFolded(session)) editorStores.session.setState({ chatFolded: false });
  enterRoom(roomId);
}
