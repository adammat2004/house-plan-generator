import { inRoof } from "../../exterior/catalog";
import { DEFAULT_HOUSE, LIMITS, WINDOW_PRESET } from "../../plan/defaults";
import { BASEMENT, basementDepth, floorIndex, storeyName } from "../../plan/levels";
import type { ExteriorElement, Id, Level, Opening, PlanDocument, Wall } from "../../plan/types";
import type { IdSource } from "../ids";
import { pinnedMessage } from "../locks";
import { fail, requireLength } from "../ops";
import { createOutline } from "./outline";
import { stairsWithout, withStairs } from "./stairs";
import type { PlanCommand } from "../types";

type AddLevel = Extract<PlanCommand, { type: "addLevel" }>;
type AddBasement = Extract<PlanCommand, { type: "addBasement" }>;
type UpdateLevel = Extract<PlanCommand, { type: "updateLevel" }>;

/** A basement's usual ceiling height, m: room for a cinema screen, or to swing in a gym. */
export const BASEMENT_HEIGHT = 2.7;

/** What a floor keeps when its outline is replaced: who it is and where it sits. */
export type LevelBase = Pick<Level, "id" | "name" | "elevation" | "defaultWallHeight" | "floorThickness">;

/**
 * A floor with `source`'s outline, wall by wall (same corners and
 * thicknesses), under fresh ids, with nothing inside. Vertex ids are taken
 * first, then wall ids, in ring order, as `outlineLevel` does.
 */
export function copyOutline(source: Level, base: LevelBase, ids: IdSource): Level {
  const ring: Wall[] = source.envelope.wallIds.map((id) => source.walls[id]);
  const vertexIds = ring.map(() => ids.next("v"));
  const wallIds = ring.map(() => ids.next("wall"));
  const vertices: Level["vertices"] = {};
  vertexIds.forEach((id, i) => (vertices[id] = { ...source.vertices[ring[i].startVertexId] }));
  const walls: Record<Id, Wall> = {};
  wallIds.forEach((id, i) => {
    walls[id] = {
      id,
      startVertexId: vertexIds[i],
      endVertexId: vertexIds[(i + 1) % ring.length],
      role: "external",
      thickness: ring[i].thickness,
      height: base.defaultWallHeight,
    };
  });
  const rear = source.rearWallId ? source.envelope.wallIds.indexOf(source.rearWallId) : -1;
  return {
    id: base.id,
    name: base.name,
    elevation: base.elevation,
    defaultWallHeight: base.defaultWallHeight,
    ...(base.floorThickness === undefined ? {} : { floorThickness: base.floorThickness }),
    vertices,
    walls,
    openings: {},
    rooms: {},
    furniture: {},
    envelope: { kind: "polygon", wallIds },
    rearWallId: rear >= 0 ? wallIds[rear] : null,
  };
}

function requireName(value: unknown): string {
  const name = typeof value === "string" ? value.trim() : "";
  if (!name) fail("invalid-value", "Floor name can't be empty.");
  if (name.length > LIMITS.maxNameLength) fail("invalid-value", `Floor name must be at most ${LIMITS.maxNameLength} characters.`);
  return name;
}

const requireFloorThickness = (value: unknown) => requireLength(value, "Floor thickness", LIMITS.minFloorThickness, LIMITS.maxFloorThickness);

/** A new top floor over the whole of the floor below, ready to divide into rooms. */
export function addLevel(doc: PlanDocument, cmd: AddLevel, ids: IdSource): PlanDocument {
  if (doc.levels.length >= LIMITS.maxLevels) fail("level-limit", `A house can have at most ${LIMITS.maxLevels} floors.`);
  const top = doc.levels[doc.levels.length - 1];
  const level = copyOutline(
    top,
    {
      id: ids.next("level"),
      name: cmd.name === undefined ? storeyName(doc.levels.length) : requireName(cmd.name),
      // Restacked once the command settles.
      elevation: top.elevation,
      defaultWallHeight: cmd.wallHeight === undefined ? top.defaultWallHeight : requireLength(cmd.wallHeight, "Ceiling height", 1, LIMITS.maxWallHeight),
      floorThickness: cmd.floorThickness === undefined ? DEFAULT_HOUSE.floorThickness : requireFloorThickness(cmd.floorThickness),
    },
    ids,
  );
  // Each wall goes up in the facing it has below.
  top.envelope.wallIds.forEach((id, i) => {
    const { finish, finishColour } = top.walls[id];
    const wall = level.walls[level.envelope.wallIds[i]];
    level.walls[wall.id] = { ...wall, ...(finish ? { finish } : {}), ...(finishColour ? { finishColour } : {}) };
  });
  if (!cmd.lineUp) return { ...doc, levels: [...doc.levels, level] };
  const [below, above] = lineUp(top, level, ids);
  return { ...doc, levels: [...doc.levels.slice(0, -1), below, above] };
}

/**
 * A bare basement under the house: as big as the ground floor, or with the
 * outline given, which may run out under the garden.
 */
export function addBasement(doc: PlanDocument, cmd: AddBasement, ids: IdSource): PlanDocument {
  if (doc.basement) fail("level-limit", "The house has a basement already.");
  const ground = doc.levels[0];
  const defaultWallHeight = cmd.wallHeight === undefined ? BASEMENT_HEIGHT : requireLength(cmd.wallHeight, "Ceiling height", 1, LIMITS.maxWallHeight);
  const floorThickness = DEFAULT_HOUSE.floorThickness;
  const base: LevelBase = { id: ids.next("level"), name: storeyName(BASEMENT), elevation: ground.elevation - basementDepth({ defaultWallHeight, floorThickness }), defaultWallHeight, floorThickness };
  const copied = copyOutline(ground, base, ids);
  const thickness = ground.walls[ground.envelope.wallIds[0]].thickness;
  const level = cmd.outline ? createOutline(copied, { type: "createOutline", outline: cmd.outline, externalThickness: thickness, wallHeight: defaultWallHeight }, ids, { asDrawn: true }) : copied;
  return { ...doc, basement: level };
}

/** Removes the basement and the stairs down to it; stairs that carry on up keep their storeys above. Pinned rooms keep it. */
export function removeBasement(doc: PlanDocument): PlanDocument {
  const pinned = Object.values(doc.basement?.rooms ?? {}).find((room) => room.locked);
  if (pinned) fail("room-pinned", pinnedMessage(pinned.name), [pinned.id]);
  const staircases = stairsWithout(doc, BASEMENT);
  const next = { ...doc };
  delete next.basement;
  return doc.staircases ? withStairs(next, staircases) : next;
}

/** The tallest window put over a door, and the most a lined-up window may be. */
const OVER_DOOR = { width: 1.2, height: WINDOW_PRESET.height };

/**
 * The outside of a new top floor, from the floor below it: a window over
 * each window (as it is, kept under the ceiling) and over each door (a
 * standard window, no wider than the door), and the dormers carried up
 * into the new roof. Walls match by their place in the outline ring.
 */
function lineUp(below: Level, above: Level, ids: IdSource): [Level, Level] {
  const wallOf = new Map(below.envelope.wallIds.map((id, i) => [id, above.envelope.wallIds[i]]));
  const openings: Record<Id, Opening> = {};
  for (const o of Object.values(below.openings)) {
    const wallId = wallOf.get(o.wallId);
    if (!wallId) continue;
    const id = ids.next("window");
    const room = above.defaultWallHeight;
    if (o.kind === "window") {
      const height = Math.min(o.height, room - 0.3);
      const sillHeight = Math.max(0, Math.min(o.sillHeight, room - height - 0.2));
      openings[id] = { id, kind: "window", wallId, offset: o.offset, width: o.width, height, sillHeight, ...(o.style ? { style: o.style } : {}), ...(o.shutters ? { shutters: true } : {}), ...(o.bay ? { bay: true } : {}), ...(o.shape ? { shape: o.shape } : {}) };
    } else {
      const width = Math.min(o.width, OVER_DOOR.width);
      const height = Math.min(OVER_DOOR.height, room - 0.3);
      openings[id] = { id, kind: "window", wallId, offset: o.offset + (o.width - width) / 2, width, height, sillHeight: Math.max(0, Math.min(WINDOW_PRESET.sillHeight, room - height - 0.2)) };
    }
  }
  const kept: Record<Id, ExteriorElement> = {};
  const raised: Record<Id, ExteriorElement> = {};
  for (const e of Object.values(below.elements ?? {})) {
    const wallId = inRoof(e.kind) ? wallOf.get(e.wallId) : undefined;
    if (wallId) raised[e.id] = { ...e, wallId };
    else kept[e.id] = e;
  }
  // Wings with their own roofs keep them, a floor higher.
  const wings = Object.entries(below.wingRoofs ?? {}).flatMap(([id, roof]) => (wallOf.has(id) ? [[wallOf.get(id)!, roof] as const] : []));
  const moved = Object.keys(raised).length > 0;
  return [
    moved ? { ...below, elements: kept } : below,
    { ...above, openings, ...(wings.length ? { wingRoofs: Object.fromEntries(wings) } : {}), ...(moved ? { elements: raised } : {}) },
  ];
}

/** When the top floor comes off, its dormers go down into the roof over the floor below, wall for wall, where the wall below is as long. */
function lowerDormers(removed: Level, below: Level): Level {
  const dormers = Object.values(removed.elements ?? {}).filter((e) => inRoof(e.kind));
  if (!dormers.length || removed.envelope.wallIds.length !== below.envelope.wallIds.length) return below;
  const wallOf = new Map(removed.envelope.wallIds.map((id, i) => [id, below.envelope.wallIds[i]]));
  const elements = { ...(below.elements ?? {}) };
  for (const d of dormers) {
    const wallId = wallOf.get(d.wallId);
    const wall = wallId ? below.walls[wallId] : undefined;
    const old = removed.walls[d.wallId];
    // Only onto a wall of the same length, so the dormer still fits where it was.
    if (!wallId || !wall || !old) continue;
    const length = (w: Wall, l: Level) => Math.hypot(l.vertices[w.endVertexId].x - l.vertices[w.startVertexId].x, l.vertices[w.endVertexId].y - l.vertices[w.startVertexId].y);
    if (Math.abs(length(wall, below) - length(old, removed)) > 1e-6) continue;
    elements[d.id] = { ...d, wallId };
  }
  return { ...below, elements };
}

/** Removes a floor and everything on it, and the storey from stairs that climb to it. The ground floor stays; pinned rooms keep their floor. */
export function removeLevel(doc: PlanDocument, levelId: Id): PlanDocument {
  const index = floorIndex(doc, levelId);
  if (index === null) return fail("not-found", "That floor no longer exists.", [levelId]);
  if (index === BASEMENT) return removeBasement(doc);
  if (index === 0) fail("invalid-value", "The ground floor can't be removed.", [levelId]);
  const pinned = Object.values(doc.levels[index].rooms).find((room) => room.locked);
  if (pinned) fail("room-pinned", pinnedMessage(pinned.name), [pinned.id]);
  let levels = doc.levels.filter((_, i) => i !== index);
  if (index === doc.levels.length - 1) levels = levels.map((l, i) => (i === index - 1 ? lowerDormers(doc.levels[index], l) : l));
  return doc.staircases ? withStairs({ ...doc, levels }, stairsWithout(doc, index)) : { ...doc, levels };
}

/** Renames a floor, sets its ceiling height on every wall, or sets the depth of the floor it stands on. */
export function updateLevel(doc: PlanDocument, index: number, cmd: UpdateLevel, under = false): Level {
  const level = doc.levels[index];
  let next = level;
  if (cmd.name !== undefined) {
    const name = requireName(cmd.name);
    if (name !== next.name) next = { ...next, name };
  }
  if (cmd.wallHeight !== undefined) {
    const height = requireLength(cmd.wallHeight, "Ceiling height", 1, LIMITS.maxWallHeight);
    const changed = Object.values(next.walls).filter((w) => w.height !== height);
    if (changed.length) {
      const walls = { ...next.walls };
      for (const w of changed) walls[w.id] = { ...w, height };
      next = { ...next, walls };
    }
    if (next.defaultWallHeight !== height) next = { ...next, defaultWallHeight: height };
  }
  if (cmd.floorThickness !== undefined) {
    if (index === 0 && !under) fail("invalid-value", "The ground floor stands on the ground, so it has no floor thickness.", [level.id]);
    const thickness = requireFloorThickness(cmd.floorThickness);
    if (thickness !== next.floorThickness) next = { ...next, floorThickness: thickness };
  }
  return next;
}
