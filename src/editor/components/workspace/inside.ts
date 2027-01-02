import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import { designById, sizeIn } from "@/domain/furniture/designs";
import { isBasement, levelOf } from "@/domain/plan/levels";
import type { Furniture, FurnitureKind, Id } from "@/domain/plan/types";
import type { FurniturePose } from "../../tools/furnitureSnap";
import { editor, editorStores } from "../../state/editor";
import { newIdPrefix } from "../../state/ids";
import { insideOf, type LightingPreset } from "../../state/stores";
import { facing3d } from "../../rendering/three/registry";
import { aim } from "../present/actions";
import { setPresentTab } from "../present/presentTabs";
import { modeAvailable, openMode } from "../shell/tools";

/**
 * Standing in a room to work on it: going in from the plan, the 3D view or
 * the list of rooms, through a door to the next, and back out. Which room is
 * the session's (`insideOf`); what its panel has open, and a new piece of
 * furniture waiting to be put down, are here.
 */

export type InsideTab = "look" | "furniture";

export interface InsideUi {
  tab: InsideTab;
  /** The part of the look a click on the walls or the floor asked for; `key` counts the asks. */
  part: { of: "walls" | "floor"; key: number } | null;
  /** The pieces to choose from are open. */
  choosing: boolean;
  /** The piece waiting to be put down. */
  adding: FurniturePose | null;
  /** The light in the rooms, apart from the house's outside them: by day, when colours read true, until another is asked for. */
  light: LightingPreset;
}

const CLOSED = { tab: "look", part: null, choosing: false, adding: null } as const satisfies Partial<InsideUi>;

export const insideStore = createStore<InsideUi>(() => ({ ...CLOSED, light: "midday" }));
export const useInside = <T>(pick: (s: InsideUi) => T): T => useStore(insideStore, pick);

/** Goes into a room, in 3D, from wherever you are. */
export function enterRoom(roomId: Id) {
  const plan = editor.current();
  const level = levelOf(plan, roomId);
  if (!level || !modeAvailable("interior")) return;
  openMode("interior");
  setPresentTab("3d");
  editor.setActiveLevel(level.id);
  editor.select({ kind: "room", id: roomId });
  insideStore.setState({ part: null, adding: null });
  const { view3d } = editorStores.session.getState();
  editor.setRenderOpen(false);
  editor.setView3d({
    split: false,
    panelOpen: false,
    camera: "interior",
    interiorRoomId: roomId,
    cameraKey: view3d.cameraKey + 1,
    upTo: isBasement(plan, level.id) ? level.id : null,
    // Cut walls and sizes are for looking in from outside.
    display: { ...view3d.display, cutaway: false, dimensions: false, furniture: true },
  });
  editor.setShow3d(true);
}

/** Back out to the whole house, seen from above. */
export function leaveRoom() {
  insideStore.setState(CLOSED);
  editor.select(null);
  editor.setView3d({ upTo: null });
  aim("orbit");
}

/** Lets go of a piece of furniture: the room itself is what's picked. */
export function pickInside(furnitureId: Id | null) {
  const roomId = insideOf(editorStores.session.getState());
  if (furnitureId) editor.select({ kind: "furniture", id: furnitureId });
  else if (roomId) editor.select({ kind: "room", id: roomId });
}

/** The walls or the floor were clicked: their colours come up in the panel. */
export function showPart(of: "walls" | "floor") {
  insideStore.setState((s) => ({ tab: "look", choosing: false, adding: null, part: { of, key: (s.part?.key ?? 0) + 1 } }));
}

/** Takes a new piece in hand, to be put down with a click in the room. */
export function takePiece(kind: FurnitureKind, design?: string) {
  pickInside(null);
  // It faces whoever puts it down, until a wall turns it.
  const rotation = (facing3d() * 90) as FurniturePose["rotation"];
  insideStore.setState({ adding: { kind, position: { x: 0, y: 0 }, rotation, ...sizeIn(kind, designById(design)), ...(design ? { design } : {}) } as FurniturePose });
}

/** Puts a piece of furniture down, and picks it. */
export function putDown(pose: FurniturePose) {
  const roomId = insideOf(editorStores.session.getState());
  const level = roomId ? levelOf(editor.current(), roomId) : undefined;
  if (!level) return;
  const id = `${newIdPrefix()}-furniture`;
  const result = editor.dispatch({ type: "addFurniture", levelId: level.id, item: { ...pose, id } as Furniture });
  if (!result.ok) return;
  insideStore.setState({ adding: null, choosing: false });
  pickInside(id);
}

/** Escape, a step at a time: the piece in hand, then the piece picked, then out of the room. */
export function stepBack() {
  const { adding, choosing } = insideStore.getState();
  if (adding) insideStore.setState({ adding: null });
  else if (editorStores.session.getState().selection?.kind === "furniture") pickInside(null);
  else if (choosing) insideStore.setState({ choosing: false });
  else leaveRoom();
}
