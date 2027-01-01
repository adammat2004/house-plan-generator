import { DEFAULT_HOUSE } from "./defaults";
import type { Id, Level, PlanDocument } from "./types";

/**
 * Floors of a house. `levels` runs from the ground up; each floor stands on
 * the one below. The basement, if there is one, is
 * kept apart (`doc.basement`): `floorsOf` has them all. Code that only ever meant "the house" reads the ground
 * floor through `groundLevel`, so single-storey assumptions stay findable.
 */

const STOREY_NAMES = ["Ground floor", "First floor", "Second floor", "Third floor"];

/** Where the basement sits in floor order: below the ground floor, which is 0. */
export const BASEMENT = -1;

/** The usual name of the floor at an index: "Ground floor", "First floor", … and "Basement" below them. */
export const storeyName = (index: number): string => (index === BASEMENT ? "Basement" : (STOREY_NAMES[index] ?? `Floor ${index + 1}`));

/** "single-storey", "two-storey", "three-storey". */
export const storeysWord = (count: number): string => `${["single", "two", "three", "four"][count - 1] ?? count}-storey`;

const SHORT_NAMES = ["Ground", "First", "Second", "Third"];

/** A floor's name for tight spaces: "Ground", "First", or its own name if it was renamed. */
export function floorLabel(doc: PlanDocument, index: number): string {
  const level = floorAt(doc, index)!;
  return level.name === storeyName(index) ? (SHORT_NAMES[index] ?? level.name) : level.name;
}

export const groundLevel = (doc: PlanDocument): Level => doc.levels[0];

/** Every floor with the basement first, for code that means the whole house inside: rooms, areas, furniture. */
export const floorsOf = (doc: PlanDocument): Level[] => (doc.basement ? [doc.basement, ...doc.levels] : doc.levels);

/** Every floor in the order a person reads a house in: from the ground up, and then what's under it. */
export const floorsListed = (doc: PlanDocument): Level[] => (doc.basement ? [...doc.levels, doc.basement] : doc.levels);

/** The floor at a place in floor order, the basement at -1. */
export const floorAt = (doc: PlanDocument, index: number): Level | undefined => (index === BASEMENT ? doc.basement : doc.levels[index]);

/** A floor's place in floor order (the basement is -1), or null when the house has no such floor. `levelIndex` only knows the floors above ground. */
export function floorIndex(doc: PlanDocument, levelId: Id): number | null {
  if (doc.basement?.id === levelId) return BASEMENT;
  const i = doc.levels.findIndex((l) => l.id === levelId);
  return i < 0 ? null : i;
}

export const isBasement = (doc: PlanDocument, levelId: Id): boolean => doc.basement?.id === levelId;

export const levelIndex = (doc: PlanDocument, levelId: Id): number => doc.levels.findIndex((l) => l.id === levelId);

export const levelById = (doc: PlanDocument, levelId: Id): Level | undefined => floorsOf(doc).find((l) => l.id === levelId);

export function levelAbove(doc: PlanDocument, levelId: Id): Level | undefined {
  const i = floorIndex(doc, levelId);
  return i === null ? undefined : doc.levels[i + 1];
}

export function levelBelow(doc: PlanDocument, levelId: Id): Level | undefined {
  const i = floorIndex(doc, levelId);
  return i === null ? undefined : floorAt(doc, i - 1);
}

/** Whether a level holds an entity: a wall, vertex, opening, room or piece of furniture, or the level itself. */
export const levelHas = (level: Level, id: Id): boolean =>
  level.id === id || id in level.walls || id in level.vertices || id in level.openings || id in level.rooms || id in level.furniture || id in (level.elements ?? {}) || id in (level.extensions ?? {}) || id in (level.grounds ?? {});

/** The floor holding an entity. Ids are unique across floors. */
export const levelOf = (doc: PlanDocument, id: Id): Level | undefined => floorsOf(doc).find((l) => levelHas(l, id));

/** The depth of the floor structure a level stands on; nothing for the ground floor. */
export const floorThicknessOf = (doc: PlanDocument, index: number): number =>
  index === 0 ? 0 : (doc.levels[index].floorThickness ?? DEFAULT_HOUSE.floorThickness);

/** From one floor's finished floor to the next one's: its ceiling height plus the floor above's structure. */
export const floorToFloor = (doc: PlanDocument, index: number): number =>
  index === BASEMENT ? (doc.basement ? basementDepth(doc.basement) : 0) : doc.levels[index].defaultWallHeight + floorThicknessOf(doc, index + 1);

/** How far a basement's floor lies below the ground floor's: its ceiling height and the ground floor's structure over it. */
export const basementDepth = (basement: Pick<Level, "defaultWallHeight" | "floorThickness">): number =>
  Math.round((basement.defaultWallHeight + (basement.floorThickness ?? DEFAULT_HOUSE.floorThickness)) * 1e6) / 1e6;

/** Where the basement must sit, given the ground floor. */
export const basementElevation = (doc: PlanDocument, basement: Level): number => Math.round((doc.levels[0].elevation - basementDepth(basement)) * 1e6) / 1e6;

/** Where each floor must sit: the ground floor stays put and every other floor stands on the one below. */
export function stackedElevations(doc: PlanDocument): number[] {
  const out: number[] = [];
  doc.levels.forEach((level, i) => {
    out.push(i === 0 ? level.elevation : Math.round((out[i - 1] + doc.levels[i - 1].defaultWallHeight + floorThicknessOf(doc, i)) * 1e6) / 1e6);
  });
  return out;
}

/** Puts every floor at its stacked elevation. Returns the same document when nothing moves. */
export function restack(document: PlanDocument): PlanDocument {
  const under = document.basement && basementElevation(document, document.basement);
  const doc = document.basement && under !== undefined && document.basement.elevation !== under ? { ...document, basement: { ...document.basement, elevation: under } } : document;
  const elevations = stackedElevations(doc);
  if (doc.levels.every((l, i) => l.elevation === elevations[i])) return doc;
  return { ...doc, levels: doc.levels.map((l, i) => (l.elevation === elevations[i] ? l : { ...l, elevation: elevations[i] })) };
}

export function replaceLevel(doc: PlanDocument, index: number, level: Level): PlanDocument {
  if (index === BASEMENT) return doc.basement === level ? doc : { ...doc, basement: level };
  if (doc.levels[index] === level) return doc;
  return { ...doc, levels: doc.levels.map((l, i) => (i === index ? level : l)) };
}

/**
 * The document as if it had only one floor, for code that works on a single
 * floor (room planners, analysis). Write the result back with `spliceLevel`.
 * Edits in a view only see its floor's ids, so they need an id prefix of
 * their own; `validateDocument` catches a clash.
 */
export function levelView(doc: PlanDocument, levelId: Id): PlanDocument {
  const level = levelById(doc, levelId);
  if (!level) throw new Error(`No floor ${levelId}.`);
  if (doc.levels.length === 1 && !doc.basement) return doc;
  const view = { ...doc, levels: [level] };
  delete view.basement;
  return view;
}

/** Puts a one-floor view's floor back into the whole document. */
export function spliceLevel(doc: PlanDocument, levelId: Id, view: PlanDocument): PlanDocument {
  const index = floorIndex(doc, levelId);
  if (index === null) throw new Error(`No floor ${levelId}.`);
  const level = view.levels.find((l) => l.id === levelId) ?? view.levels[0];
  return { ...replaceLevel(doc, index, level), name: view.name };
}

/**
 * The lowest floor an edit changed, found by identity: an edit that carries
 * up, or restacks the floors above, starts there. Null when nothing changed
 * or floors were added or removed.
 */
export function changedLevelId(before: PlanDocument, after: PlanDocument): Id | null {
  if (before.levels.length !== after.levels.length) return null;
  if (before.basement !== after.basement && before.basement && after.basement && after.levels.every((l, i) => l === before.levels[i])) return after.basement.id;
  return after.levels.find((l, i) => l !== before.levels[i])?.id ?? null;
}
