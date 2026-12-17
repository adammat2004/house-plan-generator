import { applyCommand, type PlanCommand } from "@/domain/commands";
import { ELEMENT_LABEL, ELEMENT_LIMITS } from "@/domain/exterior/catalog";
import type { ElementKind, Id, NewElement, PlanDocument } from "@/domain/plan/types";
import type { PartChange } from "../../rendering/three/viewer";
import { editor, editorStores } from "../../state/editor";

/**
 * Picking, placing and moving porches, chimneys and dormers, shared by the
 * Exterior panel, the add bar and the 3D view.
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

/** Why dormers can't be added now, or null when they can. */
export function dormerProblem(): string | null {
  const roofForm = editorStores.project.getState().appearance?.roofForm;
  return roofForm === "hipped" || roofForm === "gabled" ? null : "Dormers need a pitched roof. Pick a hipped or gabled roof under Whole house first.";
}

const commandFor = (change: PartChange): PlanCommand =>
  change.kind === "move"
    ? { type: "updateElement", elementId: change.elementId, changes: { wallId: change.spot.wallId, offset: change.spot.offset } }
    : { type: "addElement", element: newElement(change.element, change.spot.wallId, change.spot.offset, change.width) };

/** Null when the move or addition would be accepted, else why not, in words. */
export function checkPart(change: PartChange): string | null {
  if (change.kind === "add" && change.element === "dormer") {
    const why = dormerProblem();
    if (why) return why;
  }
  const result = applyCommand(editor.current(), commandFor(change));
  return result.ok ? null : (result.issues[0]?.message ?? "That doesn't fit there.");
}

/** Makes the move or addition, and picks the element. Null when done, else why not. */
export function commitPart(change: PartChange): string | null {
  const why = checkPart(change);
  if (why) return why;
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
