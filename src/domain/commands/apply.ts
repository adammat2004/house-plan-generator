import { deriveLevelGeometry } from "../geometry/derive";
import { analyzeEnvelope } from "../geometry/envelope";
import { BASEMENT, levelHas, levelIndex, replaceLevel, restack } from "../plan/levels";
import type { Id, Level, PlanDocument, Point2 } from "../plan/types";
import { createFootprint, resizeFootprint } from "./handlers/footprint";
import { addElement, deleteElement, followElements, setWallFinish, updateElement } from "./handlers/exterior";
import { forgetCovered, LIFTS_EXTENSIONS, pruneWingRoofs, setWingRoof, withoutExtensions } from "./handlers/extensions";
import { addExtension, deleteExtension, liftAll, placeAll, updateExtension } from "./handlers/extensionStoreys";
import { addFurniture, deleteFurniture, replaceFurniture, updateFurniture } from "./handlers/furniture";
import { addGround, deleteGround, setBareGarden, updateGround } from "./handlers/grounds";
import { addBasement, addLevel, removeLevel, updateLevel } from "./handlers/levels";
import { setRearWall, updateRoom } from "./handlers/metadata";
import { addOpening, deleteOpening, updateOpening } from "./handlers/openings";
import { openingsGiveWay } from "./handlers/openingsGiveWay";
import { createOutline, moveOutlineEdge } from "./handlers/outline";
import { addStairs, deleteStairs, updateStairs } from "./handlers/stairs";
import { addWall, deleteWall, moveWall, moveWallEndpoint, openWall, recessWall, updateWall } from "./handlers/walls";
import { IdSource } from "./ids";
import { pinnedMessage, pinnedRoomChanges, roomPinnedBy } from "./locks";
import { CommandFailure, fail } from "./ops";
import { reconcileRooms } from "./reconcile";
import { loadPlanDocument } from "./serialization";
import { carryUp, onFloorIssues, validateStack } from "./stack";
import type { CommandResult, PlanCommand, PlanIssue } from "./types";
import { validateLevel, validateLevelSemantics, validateLevelStructure } from "./validate";

/**
 * Applies one command as an atomic transaction:
 * transform → carry up to the floors above → derive topology → reconcile
 * rooms → validate → check pins → restack the floors → check between floors → commit.
 *
 * Pure: the input document is never mutated, and a failure returns
 * structured issues while the caller keeps its last valid document.
 */
export function applyCommand(document: PlanDocument, command: PlanCommand): CommandResult {
  try {
    return run(document, command);
  } catch (error) {
    if (error instanceof CommandFailure) return { ok: false, issues: error.issues };
    throw error;
  }
}

function run(document: PlanDocument, command: PlanCommand): CommandResult {
  if (command.type === "replaceDocument") {
    const loaded = loadPlanDocument(command.document);
    if (!loaded.ok) return { ok: false, issues: loaded.issues };
    return { ok: true, document: loaded.document, createdIds: [], changed: true };
  }
  if (command.type === "renameDocument") {
    const name = typeof command.name === "string" ? command.name.trim() : "";
    if (name.length === 0) fail("invalid-value", "Project name can't be empty.");
    if (name.length > 200) fail("invalid-value", "Project name must be at most 200 characters.");
    if (name === document.name) return unchanged(document);
    return { ok: true, document: { ...document, name }, createdIds: [], changed: true };
  }

  const ids = new IdSource(command.idPrefix, document);
  if (command.type === "addBasement") {
    const dug = addBasement(document, command, ids);
    const settled = settleLevel(null, null, dug.basement!, ids, Object.values(document.levels[0].rooms).map((r) => r.name));
    return settled.ok ? withBasement(dug, settled.level, ids) : settled;
  }
  if (document.basement && command.type !== "removeLevel" && inBasement(document, command)) return runUnder(document, command, ids);
  if (document.levels[0]?.extensions && LIFTS_EXTENSIONS.has(command.type)) return runLifted(document, command as FloorCommand, ids);
  return runOn(document, command, ids);
}

/** Whether a command acts on the basement: it names that floor, or something on it. */
function inBasement(document: PlanDocument, command: FloorCommand): boolean {
  if (command.levelId !== undefined) return command.levelId === document.basement!.id;
  const id = namedEntity(command);
  return typeof id === "string" && levelHas(document.basement!, id);
}

/** What a basement can't have: the outside of the house, and floors on top of it. */
const ABOVE_GROUND: ReadonlySet<PlanCommand["type"]> = new Set(["addElement", "updateElement", "deleteElement", "addGround", "updateGround", "deleteGround", "setBareGarden", "addExtension", "updateExtension", "deleteExtension", "setWingRoof", "setWallFinish"]);

/** Edits the basement as a floor on its own, then checks it under the house. */
function runUnder(document: PlanDocument, command: FloorCommand, ids: IdSource): CommandResult {
  if (ABOVE_GROUND.has(command.type)) fail("invalid-value", "A basement is underground, so there's nothing to change on its outside.", [document.basement!.id]);
  const alone: PlanDocument = { ...document, levels: [document.basement!] };
  delete alone.basement;
  delete alone.staircases;
  const result = runOn(alone, command, ids, true);
  if (!result.ok) return { ok: false, issues: onFloorIssues(BASEMENT, result.issues) };
  return result.changed ? withBasement(document, result.document.levels[0], ids) : unchanged(document);
}

function withBasement(document: PlanDocument, basement: Level, ids: IdSource): CommandResult {
  const next = restack({ ...document, basement });
  const issues = validateStack(next);
  return issues.length ? { ok: false, issues } : { ok: true, document: next, createdIds: ids.created, changed: true };
}

/**
 * Edits the house's walls with its extensions off, then puts them back on
 * the walls as they now are. A drag of an extension's own wall becomes an
 * edit of the extension.
 */
function runLifted(document: PlanDocument, command: FloorCommand, ids: IdSource): CommandResult {
  const { document: bare, lifted } = liftAll(document);
  const at = command.type === "addLevel" || command.type === "removeLevel" ? 0 : targetIndex(document, command);
  const own = withoutExtensions(document, at, command, bare.levels[at]) as FloorCommand;
  if (own.type === "updateExtension") return runOn(document, own, ids);
  const result = runOn(bare, own, ids);
  if (!result.ok) {
    // Something put away behind an extension can't be seen, so it gives way rather than stop the edit.
    const named = new Set(result.issues.flatMap((i) => i.entityIds));
    const levels = document.levels.map((l) => (l.extensions ? forgetCovered(l, named) : l));
    return levels.every((l, i) => l === document.levels[i]) ? result : runLifted({ ...document, levels }, command, new IdSource(command.idPrefix, document));
  }
  if (!result.changed) return unchanged(document);
  const next = placeAll(result.document, lifted, ids);
  const issues = [...next.levels.flatMap((l, i) => (l === result.document.levels[i] ? [] : i ? onFloorIssues(i, validateLevel(l)) : validateLevel(l))), ...validateStack(next)];
  if (issues.length) return { ok: false, issues };
  const pinned = document.levels.flatMap((was) => {
    const now = next.levels.find((l) => l.id === was.id);
    return now && was.extensions ? pinnedRoomChanges(was, now, { furniture: false }) : [];
  });
  if (pinned.length) return { ok: false, issues: pinned.map((p) => ({ code: "room-pinned", message: pinnedMessage(p.name), entityIds: [p.roomId] })) };
  return { ok: true, document: next, createdIds: ids.created, changed: true };
}

function runOn(document: PlanDocument, command: FloorCommand, ids: IdSource, under = false): CommandResult {
  const edit = transform(document, command, ids, under);
  if (edit.document === document) return unchanged(document);

  const settled = settle(document, edit, ids);
  if (!settled.ok) return settled;
  let next = settled.document;
  if (next.levels.length > 1 || next.staircases || next.basement) {
    next = restack(next);
    const issues = validateStack(next);
    if (issues.length) return { ok: false, issues };
  }
  return { ok: true, document: next, createdIds: ids.created, changed: true };
}

interface Edit {
  document: PlanDocument;
  /** The floor the command acts on. */
  target: number;
  /** Floors built afresh: their rooms start over rather than following the old ones. */
  fresh: Set<Id>;
  /** The edit already says which room is which and where everything on the walls went. */
  whole?: boolean;
}

/** The entity a command names, whose floor it acts on. */
function namedEntity(command: PlanCommand): Id | null | undefined {
  switch (command.type) {
    case "moveOutlineEdge":
    case "moveWall":
    case "moveWallEndpoint":
    case "openWall":
    case "recessWall":
    case "updateWall":
    case "deleteWall":
    case "setRearWall":
    case "setWingRoof":
      return command.wallId;
    case "addExtension":
      return command.extension?.wallId;
    case "updateExtension":
    case "deleteExtension":
      return command.extensionId;
    case "updateGround":
    case "deleteGround":
      return command.groundId;
    case "setWallFinish":
      return Array.isArray(command.wallIds) ? command.wallIds[0] : null;
    case "addElement":
      return command.element?.wallId;
    case "updateElement":
    case "deleteElement":
      return command.elementId;
    case "addOpening":
      return command.opening?.wallId;
    case "updateOpening":
    case "deleteOpening":
      return command.openingId;
    case "updateRoom":
      return command.roomId;
    case "updateFurniture":
    case "deleteFurniture":
      return command.furnitureId;
    case "replaceFurniture":
      return Array.isArray(command.remove) ? command.remove[0] : null;
    default:
      return null;
  }
}

/** The floor a command acts on: the one it names, else the one holding what it names, else the ground floor. */
function targetIndex(document: PlanDocument, command: PlanCommand): number {
  if (command.levelId !== undefined) {
    const index = levelIndex(document, command.levelId);
    if (index < 0) fail("not-found", "That floor no longer exists.", [command.levelId]);
    return index;
  }
  const id = namedEntity(command);
  const index = typeof id === "string" ? document.levels.findIndex((l) => levelHas(l, id)) : -1;
  return Math.max(index, 0);
}

/** Where an upper floor's new rectangle starts: over the floor below's lower-left outside corner. */
function cornerOf(level: Level): Point2 {
  const env = analyzeEnvelope(level);
  return env.ok ? { x: env.info.outsideRect.minX, y: env.info.outsideRect.minY } : { x: 0, y: 0 };
}

/** Commands that edit floors, as opposed to replacing or renaming the whole document. */
type FloorCommand = Exclude<PlanCommand, { type: "renameDocument" | "replaceDocument" | "addBasement" }>;

function transform(document: PlanDocument, command: FloorCommand, ids: IdSource, under: boolean): Edit {
  if (command.type === "addLevel") {
    const doc = addLevel(document, command, ids);
    return { document: doc, target: doc.levels.length - 1, fresh: new Set([doc.levels[doc.levels.length - 1].id]) };
  }
  if (command.type === "removeLevel") return { document: removeLevel(document, command.levelId), target: 0, fresh: new Set() };
  if (command.type === "addStairs" || command.type === "updateStairs" || command.type === "deleteStairs") {
    const doc =
      command.type === "addStairs"
        ? addStairs(document, command.staircase, ids)
        : command.type === "updateStairs"
          ? updateStairs(document, command.staircaseId, command.changes)
          : deleteStairs(document, command.staircaseId);
    return { document: doc, target: 0, fresh: new Set() };
  }

  // An extension is edited on every floor it's on.
  if (command.type === "addExtension") return { document: addExtension(document, command.extension, ids), target: 0, fresh: new Set(), whole: true };
  if (command.type === "updateExtension") return { document: updateExtension(document, command.extensionId, command.changes, ids), target: 0, fresh: new Set(), whole: true };
  if (command.type === "deleteExtension") return { document: deleteExtension(document, command.extensionId), target: 0, fresh: new Set(), whole: true };

  const index = targetIndex(document, command);
  const level = document.levels[index];
  if (!level) fail("invalid-structure", "The document has no level.");
  // A wall around a pinned room stays put (its height may change): say so before anything else the edit would break.
  if (command.type === "moveWall" || command.type === "recessWall" || command.type === "openWall" || command.type === "deleteWall" || (command.type === "updateWall" && command.thickness !== undefined)) {
    const room = roomPinnedBy(level, command.wallId);
    if (room) fail("room-pinned", pinnedMessage(room.name), [room.id]);
  }
  const fresh = new Set<Id>();
  const place = { ground: index === 0, top: index === document.levels.length - 1 };
  let next: Level;

  switch (command.type) {
    case "createFootprint":
      next = createFootprint(level, command, ids, index > 0 ? cornerOf(document.levels[index - 1]) : under ? cornerOf(level) : undefined);
      fresh.add(level.id);
      break;
    case "createOutline":
      next = createOutline(level, command, ids, { asDrawn: index > 0 || under });
      fresh.add(level.id);
      break;
    case "resizeFootprint":
      next = resizeFootprint(level, command);
      break;
    case "moveOutlineEdge":
      next = moveOutlineEdge(level, command, ids);
      break;
    case "addWall":
      next = addWall(level, command, ids);
      break;
    case "moveWall":
      next = moveWall(level, command, ids);
      break;
    case "moveWallEndpoint":
      next = moveWallEndpoint(level, command, ids);
      break;
    case "recessWall":
      next = recessWall(level, command, ids);
      break;
    case "openWall":
      next = openWall(level, command, ids);
      break;
    case "updateWall":
      next = updateWall(level, command);
      break;
    case "deleteWall":
      next = deleteWall(level, command.wallId);
      break;
    case "addOpening":
      if (typeof command.opening?.id === "string" && ids.isTaken(command.opening.id)) fail("invalid-value", "An entity with that id already exists.", [command.opening.id]);
      next = addOpening(level, command.opening);
      ids.reserve(command.opening.id);
      break;
    case "updateOpening":
      next = updateOpening(level, command.openingId, command.changes);
      break;
    case "deleteOpening":
      next = deleteOpening(level, command.openingId);
      break;
    case "updateRoom":
      next = updateRoom(level, command.roomId, command.changes);
      break;
    case "addFurniture":
      if (typeof command.item?.id === "string" && ids.isTaken(command.item.id)) fail("invalid-value", "An entity with that id already exists.", [command.item.id]);
      next = addFurniture(level, command.item);
      ids.reserve(command.item.id);
      break;
    case "updateFurniture":
      next = updateFurniture(level, command.furnitureId, command.changes);
      break;
    case "deleteFurniture":
      next = deleteFurniture(level, [command.furnitureId]);
      break;
    case "replaceFurniture":
      if (!Array.isArray(command.remove) || !Array.isArray(command.add)) fail("invalid-value", "Nothing to change.");
      for (const item of command.add) {
        if (typeof item?.id === "string" && ids.isTaken(item.id) && !command.remove.includes(item.id)) fail("invalid-value", "An entity with that id already exists.", [item.id]);
      }
      next = replaceFurniture(level, command.remove, command.add);
      for (const item of command.add) ids.reserve(item.id);
      break;
    case "setRearWall":
      next = setRearWall(level, command.wallId);
      break;
    case "updateLevel":
      next = updateLevel(document, index, command, under);
      break;
    case "setWallFinish":
      next = setWallFinish(level, command.wallIds, command.finish, command.colour);
      break;
    case "addElement":
      next = addElement(level, command.element, ids, place);
      break;
    case "updateElement":
      next = updateElement(level, command.elementId, command.changes, place);
      break;
    case "deleteElement":
      next = deleteElement(level, command.elementId);
      break;
    case "addGround":
    case "updateGround":
    case "deleteGround":
    case "setBareGarden":
      if (index > 0) fail("invalid-value", "Patios, driveways and garages stand on the ground.");
      next =
        command.type === "addGround"
          ? addGround(level, command.ground, ids)
          : command.type === "updateGround"
            ? updateGround(level, command.groundId, command.changes)
            : command.type === "deleteGround"
              ? deleteGround(level, command.groundId)
              : setBareGarden(level, command.part, command.bare);
      break;
    case "setWingRoof":
      next = setWingRoof(level, command.wallId, command.roof);
      break;
    default: {
      const unknown: never = command;
      fail("invalid-value", `Unknown command ${(unknown as { type: string }).type}.`);
    }
  }

  if (next === level) return { document, target: index, fresh };
  if ("openingsGiveWay" in command && command.openingsGiveWay) next = openingsGiveWay(level, next);
  let doc = replaceLevel(document, index, next);
  if ((command.type === "createFootprint" || command.type === "createOutline") && command.name?.trim()) doc = { ...doc, name: command.name.trim() };
  if (document.levels.length > 1) doc = carryUp(document, doc, index, command, ids, fresh);
  return { document: doc, target: index, fresh };
}

type Settled = { ok: true; document: PlanDocument } | { ok: false; issues: PlanIssue[] };

/** Derives, reconciles and validates every floor the edit changed. Problems on another floor than the one edited say which. */
function settle(before: PlanDocument, edit: Edit, ids: IdSource): Settled {
  const after = edit.document;
  let document = after;
  for (const [i, level] of after.levels.entries()) {
    const previous = before.levels.find((l) => l.id === level.id) ?? null;
    if (previous === level) continue;
    const elsewhere = after.levels.length > 1 ? after.levels.filter((_, j) => j !== i).flatMap((l) => Object.values(l.rooms).map((r) => r.name)) : [];
    const result = settleLevel(edit.fresh.has(level.id) ? null : previous, previous, level, ids, elsewhere, edit.whole);
    if (!result.ok) return { ok: false, issues: i === edit.target ? result.issues : onFloorIssues(i, result.issues) };
    document = replaceLevel(document, i, result.level);
  }
  return { ok: true, document };
}

type SettledLevel = { ok: true; level: Level } | { ok: false; issues: PlanIssue[] };

function settleLevel(reconcileFrom: Level | null, previous: Level | null, level: Level, ids: IdSource, namesElsewhere: readonly string[], whole = false): SettledLevel {
  let next = level;
  const geometry = deriveLevelGeometry(next);
  const structural = validateLevelStructure(next, geometry);
  if (structural.length) return { ok: false, issues: structural };

  const geometryChanged =
    reconcileFrom === null ||
    next.walls !== reconcileFrom.walls ||
    next.vertices !== reconcileFrom.vertices ||
    next.envelope !== reconcileFrom.envelope;
  if (geometryChanged && !whole) next = reconcileRooms(reconcileFrom, next, ids, namesElsewhere);
  // Porches, chimneys and dormers keep their place on the walls that moved or split.
  if (geometryChanged && !whole && previous) next = followElements(previous, next);
  if (geometryChanged) next = pruneWingRoofs(next);

  const semantic = validateLevelSemantics(next, geometry);
  if (semantic.length) return { ok: false, issues: semantic };

  // Pinned rooms keep their shape, doors and windows. Furniture stays free.
  if (previous && (geometryChanged || next.openings !== previous.openings)) {
    const pinned = pinnedRoomChanges(previous, next, { furniture: false });
    if (pinned.length) {
      return { ok: false, issues: pinned.map((p) => ({ code: "room-pinned", message: pinnedMessage(p.name), entityIds: [p.roomId] })) };
    }
  }
  return { ok: true, level: next };
}

function unchanged(document: PlanDocument): CommandResult {
  return { ok: true, document, createdIds: [], changed: false };
}
