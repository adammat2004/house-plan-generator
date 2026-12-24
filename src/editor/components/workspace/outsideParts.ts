import { applyCommand, type NewExtension, type PlanCommand } from "@/domain/commands";
import { extensionById } from "@/domain/exterior/extensions";
import { ELEMENT_LABEL, ELEMENT_LIMITS } from "@/domain/exterior/catalog";
import type { ElementKind, Id, NewElement, Opening, PlanDocument, SectionRoof } from "@/domain/plan/types";
import { houseAxes, newExtensionWidth } from "../../rendering/three/extensionDrag";
import { dormerShows } from "../../rendering/three/dormerFit";
import type { PartChange } from "../../rendering/three/viewer";
import { editor, editorStores } from "../../state/editor";
import { newIdPrefix } from "../../state/ids";
import { outsideOf } from "../../state/outside";
import { aim } from "../present/actions";
import { addOpeningHere } from "../shell/planActions";

/**
 * Picking, placing and moving porches, chimneys, dormers, doors and
 * windows, shared by the Exterior panel, the add bar and the 3D view.
 */

/** A new element with the usual sizes. */
export function newElement(kind: ElementKind, wallId: Id, offset: number, width: number = ELEMENT_LIMITS[kind].width.default): NewElement {
  if (kind === "porch") return { kind, wallId, offset, width, depth: ELEMENT_LIMITS.porch.depth.default, roof: "gabled" };
  if (kind === "chimney") return { kind, wallId, offset, width, depth: ELEMENT_LIMITS.chimney.depth.default };
  return { kind, wallId, offset, width, roof: "gabled" };
}

/** Picks a porch, chimney or dormer: its floor comes on show, and it's selected. */
export function pickElement(plan: PlanDocument, elementId: Id) {
  const level = plan.levels.find((l) => l.elements?.[elementId]);
  if (!level) return;
  editor.setActiveLevel(level.id === plan.levels[0].id ? null : level.id);
  editor.select({ kind: "element", id: elementId });
}

/** Picks an extension, on the ground floor. */
export function pickExtension(extensionId: Id) {
  editor.setActiveLevel(null);
  editor.select({ kind: "extension", id: extensionId });
}

/** Picks a wing of the house, by the wall at its end. */
export function pickWing(plan: PlanDocument, wallId: Id) {
  const level = plan.levels.find((l) => l.walls[wallId]);
  if (!level) return;
  editor.setActiveLevel(level.id === plan.levels[0].id ? null : level.id);
  editor.select({ kind: "wing", id: wallId });
}

/** The roof a new extension starts with: flat beside a taller house or a flat roof, else the house's own shape. */
function newExtensionRoof(): SectionRoof {
  const form = editorStores.project.getState().appearance?.roofForm;
  return { form: editor.current().levels.length > 1 || !form ? "flat" : form };
}

/** The id the next extension takes; made fresh after each one lands. */
let nextExtensionId = `${newIdPrefix()}-ext`;

/** Adds one and picks it. Null when done, else why not. */
function addExtension(extension: Omit<NewExtension, "id">): string | null {
  const id = nextExtensionId;
  const result = editor.dispatch({ type: "addExtension", extension: { ...extension, id } });
  if (!result.ok) return result.issues[0]?.message ?? "An extension doesn't fit there.";
  nextExtensionId = `${newIdPrefix()}-ext`;
  pickExtension(id);
  return null;
}

/** A new extension by click: in the middle of the picked ground-floor wall, else at the back of the house, else wherever there's room. */
export function addExtensionOutside(wallId: Id | null): string | null {
  const plan = editor.current();
  const ground = plan.levels[0];
  const axes = houseAxes(ground);
  const walls = outsideOf(plan)[0]?.walls.filter((w) => axes.has(w.wallId)) ?? [];
  const order = [...walls.filter((w) => w.wallId === wallId), ...(["back", "left", "right", "front"] as const).flatMap((f) => walls.filter((w) => w.facing === f).sort((a, b) => b.length - a.length))];
  for (const w of order) {
    const axis = axes.get(w.wallId)!;
    const width = newExtensionWidth(axis);
    const extension = { wallId: w.wallId, width, offset: (axis.length - width) / 2, roof: newExtensionRoof() };
    if (!applyCommand(plan, { type: "addExtension", extension }).ok) continue;
    const why = addExtension(extension);
    // At the back, so the view goes round to it unless that wall was the one being looked at.
    if (!why && w.wallId !== wallId && w.facing === "back") aim("exterior");
    return why;
  }
  return "There's no wall with room for an extension. Make the house bigger first.";
}

/** Another like it: beside it on its wall if there's room, else on another wall. Null when done, else why not. */
export function copyExtension(extensionId: Id): string | null {
  const plan = editor.current();
  const x = extensionById(plan.levels[0], extensionId);
  if (!x) return "That extension no longer exists.";
  const axes = houseAxes(plan.levels[0]);
  const order = [x.beyondWallId, x.hostWallId, ...[...axes.keys()].filter((id) => id !== x.beyondWallId && id !== x.hostWallId)];
  for (const wallId of order) {
    const axis = axes.get(wallId);
    if (!axis) continue;
    const extension = { copyOf: extensionId, wallId, offset: (axis.length - x.width) / 2 };
    if (applyCommand(plan, { type: "addExtension", extension }).ok) return addExtension(extension);
  }
  return "There's no wall with room for another one this size.";
}

/** Why dormers can't be added now, or null when they can. */
export function dormerProblem(): string | null {
  const roofForm = editorStores.project.getState().appearance?.roofForm;
  return roofForm === "hipped" || roofForm === "gabled" ? null : "Dormers need a pitched roof. Pick a hipped or gabled roof under Whole house first.";
}

const NO_SLOPE = "A dormer needs a roof slope above the wall, and this is a gable end or has none. Try another side.";

/** Whether a dormer here would show on the roof as it is now. */
export function dormerShowsAt(at: { wallId: Id; offset: number; width: number }): boolean {
  const look = editorStores.project.getState().appearance;
  return !!look && dormerShows(editor.current(), look, at);
}

/** Picks a door or window: its floor comes on show, and it's selected. */
export function pickOpening(plan: PlanDocument, openingId: Id) {
  const level = plan.levels.find((l) => l.openings[openingId]);
  if (!level) return;
  editor.setActiveLevel(level.id === plan.levels[0].id ? null : level.id);
  editor.select({ kind: "opening", id: openingId });
}

/** The id the next door or window added from outside takes; made fresh after each one lands. */
let nextOpeningId = `${newIdPrefix()}-out`;

function commandFor(change: PartChange): PlanCommand {
  switch (change.kind) {
    case "move":
      return { type: "updateElement", elementId: change.elementId, changes: { wallId: change.spot.wallId, offset: change.spot.offset } };
    case "add":
      return { type: "addElement", element: newElement(change.element, change.spot.wallId, change.spot.offset, change.width) };
    case "moveOpening":
      return { type: "updateOpening", openingId: change.openingId, changes: { wallId: change.spot.wallId, offset: change.spot.offset, ...(change.sill !== undefined ? { sillHeight: change.sill } : {}) } };
    case "addExtension":
      return { type: "addExtension", extension: { wallId: change.spot.wallId, offset: change.spot.offset, width: change.width, roof: newExtensionRoof() } };
    case "addOpening": {
      const { size, spot } = change;
      const base = { id: nextOpeningId, wallId: spot.wallId, offset: spot.offset, width: size.width, height: size.height };
      // Outside walls run counterclockwise, so a door swinging to the left opens into the house.
      const opening: Opening = change.opening === "door" ? { ...base, kind: "door", hinge: "start", swingSide: "left" } : { ...base, kind: "window", sillHeight: size.sill };
      return { type: "addOpening", opening };
    }
  }
}

/** Null when the move or addition would be accepted, else why not, in words. */
export function checkPart(change: PartChange): string | null {
  const plan = editor.current();
  const moved = change.kind === "move" ? plan.levels.map((l) => l.elements?.[change.elementId]).find(Boolean) : undefined;
  if ((change.kind === "add" && change.element === "dormer") || (change.kind === "move" && moved?.kind === "dormer")) {
    const why = dormerProblem() ?? (dormerShowsAt({ ...change.spot, width: change.kind === "add" ? change.width : moved!.width }) ? null : NO_SLOPE);
    if (why) return why;
  }
  const result = applyCommand(plan, commandFor(change));
  return result.ok ? null : (result.issues[0]?.message ?? "That doesn't fit there.");
}

/** Makes the move or addition, and picks what moved or was added. Null when done, else why not. */
export function commitPart(change: PartChange): string | null {
  const why = checkPart(change);
  if (why) return why;
  if (change.kind === "addExtension") return addExtension({ wallId: change.spot.wallId, offset: change.spot.offset, width: change.width, roof: newExtensionRoof() });
  if (change.kind === "addOpening" || change.kind === "moveOpening") {
    const command = commandFor(change);
    const result = editor.dispatch(command);
    if (!result.ok) return result.issues[0]?.message ?? "That doesn't fit there.";
    const id = change.kind === "moveOpening" ? change.openingId : nextOpeningId;
    if (change.kind === "addOpening") nextOpeningId = `${newIdPrefix()}-out`;
    pickOpening(editor.current(), id);
    return null;
  }
  const before = new Set(editor.current().levels.flatMap((l) => Object.keys(l.elements ?? {})));
  const result = editor.dispatch(commandFor(change));
  if (!result.ok) return result.issues[0]?.message ?? "That doesn't fit there.";
  const plan = editor.current();
  const id = change.kind === "move" ? change.elementId : plan.levels.flatMap((l) => Object.keys(l.elements ?? {})).find((e) => !before.has(e));
  if (id) pickElement(plan, id);
  return null;
}

/** "Porch on the front wall" and the like. */
export const partLabel = (kind: ElementKind, wallName: string | null) => (wallName ? `${ELEMENT_LABEL[kind]} on the ${wallName.toLowerCase()}` : ELEMENT_LABEL[kind]);

/** A storey on top, its windows lined up over the floor below and the dormers carried up into its roof. Null when done, else why not. */
export function addStorey(): string | null {
  const result = editor.dispatch({ type: "addLevel", lineUp: true });
  if (!result.ok) return result.issues[0]?.message ?? "Another storey doesn't fit.";
  const plan = editor.current();
  const added = plan.levels[plan.levels.length - 1];
  editor.select(null);
  editor.setActiveLevel(null);
  editor.notify("success", `Added the ${added.name.toLowerCase()}, with windows over the ones below. Undo to take it off.`);
  return null;
}

/** Takes the top storey off, and what's on it. Null when done, else why not. */
export function removeStorey(): string | null {
  const plan = editor.current();
  if (plan.levels.length < 2) return "A house keeps its ground floor.";
  const top = plan.levels[plan.levels.length - 1];
  editor.select(null);
  editor.setActiveLevel(null);
  const result = editor.removeFloor(top.id);
  return result.ok ? null : (result.issues[0]?.message ?? "That storey can't come off.");
}

/**
 * A door or window of the usual size on the picked wall, else the front
 * wall of the ground floor: in the middle of the widest clear stretch.
 */
export function addOpeningOutside(kind: "window" | "door", wallId: Id | null): string | null {
  const plan = editor.current();
  const wall = wallId ?? outsideOf(plan)[0]?.walls.find((w) => w.facing === "front")?.wallId ?? null;
  if (!wall) return "There's no outside wall to put it on.";
  const before = new Set(plan.levels.flatMap((l) => Object.keys(l.openings)));
  addOpeningHere(wall, kind);
  const added = editor.current().levels.flatMap((l) => Object.keys(l.openings)).find((id) => !before.has(id));
  return added ? null : `There's no room for a ${kind} on that wall. Drag one to where you want it instead.`;
}
