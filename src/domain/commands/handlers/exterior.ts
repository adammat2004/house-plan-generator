import { BALUSTRADES, elementGroup, ELEMENT_KINDS, ELEMENT_LABEL, ELEMENT_LIMITS, ELEMENT_ROOFS, EXTERIOR_FINISHES, inRoof, PORCH_STYLES, takesWallColour, WALL_COLOURS } from "../../exterior/catalog";
import { extensionOfWall } from "../../exterior/extensions";
import { deriveLevelGeometry, openingHostIntervals, type LevelGeometry } from "../../geometry/derive";
import { EPS, roundToPrecision } from "../../geometry/numeric";
import { dot, sub } from "../../geometry/vector";
import { pointAtParam, type WallAxis } from "../../geometry/walls";
import type { ExteriorElement, Id, Level, NewElement, Point2, WallColour, WallFinish } from "../../plan/types";
import type { IdSource } from "../ids";
import { fail } from "../ops";
import { addOpening, deleteOpening } from "./openings";
import type { ElementChanges, PlanIssue } from "../types";

/**
 * The exterior model's edits: a finish per outside wall, and porches,
 * chimneys and dormers hosted on outside walls. Window styles are opening
 * edits (handlers/openings.ts).
 */

/** Where on the house a floor is, for the rules on which floor an element may stand. */
export interface FloorPlace {
  ground: boolean;
  top: boolean;
}

export function setWallFinish(level: Level, wallIds: readonly Id[], finish: WallFinish | null, colour: WallColour | null | undefined): Level {
  if (!Array.isArray(wallIds) || wallIds.length === 0) fail("invalid-value", "Pick at least one outside wall.");
  if (finish !== null && !(EXTERIOR_FINISHES as readonly string[]).includes(finish)) fail("invalid-value", "Unknown wall finish.");
  if (colour != null && !(WALL_COLOURS as readonly string[]).includes(colour)) fail("invalid-value", "Unknown wall colour.");
  if (colour != null && finish !== null && !takesWallColour(finish)) fail("invalid-value", "Only render, painted brick and weatherboard take a colour.");
  if (colour != null && finish === null) fail("invalid-value", "Pick a finish for the colour to go on.");
  const walls = { ...level.walls };
  let changed = false;
  for (const id of wallIds) {
    const wall = level.walls[id];
    if (!wall) fail("not-found", "That wall no longer exists.", [id]);
    if (wall.role !== "external") fail("invalid-value", "Only outside walls have a finish.", [id]);
    const next = { ...wall };
    delete next.finish;
    delete next.finishColour;
    if (finish !== null) next.finish = finish;
    if (finish !== null && colour != null) next.finishColour = colour;
    if (JSON.stringify(next) === JSON.stringify(wall)) continue;
    walls[id] = next;
    changed = true;
  }
  return changed ? { ...level, walls } : level;
}

const round = (v: unknown, label: string): number => {
  if (typeof v !== "number" || !Number.isFinite(v)) fail("invalid-value", `${label} must be a number.`);
  return roundToPrecision(v);
};

/** A complete, normalised element, or a failure saying what's wrong with it. */
function normalise(input: ExteriorElement, place: FloorPlace): ExteriorElement {
  if (!input || !(ELEMENT_KINDS as readonly string[]).includes(input.kind)) fail("invalid-value", "Unknown kind of element.");
  const label = ELEMENT_LABEL[input.kind];
  if (typeof input.wallId !== "string") fail("invalid-value", `${label} needs a wall.`);
  const offset = round(input.offset, `${label} position`);
  const width = round(input.width, `${label} width`);
  const limits = ELEMENT_LIMITS[input.kind].width;
  if (width < limits.min - EPS || width > limits.max + EPS) fail("invalid-value", `${label} width must be between ${limits.min} m and ${limits.max} m.`, [input.id]);
  const base = { id: input.id, wallId: input.wallId, offset, width };
  if (input.kind === "porch" || input.kind === "chimney") {
    if (!place.ground) fail("invalid-value", `A ${label.toLowerCase()} stands on the ground floor.`, [input.id]);
    const depth = round(input.depth, `${label} depth`);
    const d = ELEMENT_LIMITS[input.kind].depth;
    if (depth < d.min - EPS || depth > d.max + EPS) fail("invalid-value", `${label} depth must be between ${d.min} m and ${d.max} m.`, [input.id]);
    if (input.kind === "porch") {
      if (!(ELEMENT_ROOFS as readonly string[]).includes(input.roof)) fail("invalid-value", "A porch roof is flat or gabled.", [input.id]);
      if (input.style !== undefined && !(PORCH_STYLES as readonly string[]).includes(input.style)) fail("invalid-value", "Unknown porch style.", [input.id]);
      return { ...base, kind: "porch", depth, roof: input.roof, ...(input.style && input.style !== "posts" ? { style: input.style } : {}) };
    }
    if (input.finish !== undefined && !(EXTERIOR_FINISHES as readonly string[]).includes(input.finish)) fail("invalid-value", "Unknown chimney finish.", [input.id]);
    return { ...base, kind: "chimney", depth, ...(input.finish ? { finish: input.finish } : {}) };
  }
  if (input.kind === "balcony") {
    if (place.ground) fail("invalid-value", "A balcony goes on an upper floor. Add a storey first, or a patio at ground level.", [input.id]);
    const depth = round(input.depth, `${label} depth`);
    const d = ELEMENT_LIMITS.balcony.depth;
    if (depth < d.min - EPS || depth > d.max + EPS) fail("invalid-value", `${label} depth must be between ${d.min} m and ${d.max} m.`, [input.id]);
    if (input.balustrade !== undefined && !(BALUSTRADES as readonly string[]).includes(input.balustrade)) fail("invalid-value", "Unknown balustrade.", [input.id]);
    return { ...base, kind: "balcony", depth, ...(input.balustrade && input.balustrade !== "metal" ? { balustrade: input.balustrade } : {}), ...(input.door ? { door: input.door } : {}) };
  }
  if (!place.top) fail("invalid-value", `${label.endsWith("s") ? label : `${label}s`} go in the roof, above the top floor.`, [input.id]);
  if (input.kind === "solar" || input.kind === "rooflight") {
    const depth = round(input.depth, `${label} length`);
    const d = ELEMENT_LIMITS[input.kind].depth;
    if (depth < d.min - EPS || depth > d.max + EPS) fail("invalid-value", `${label} must be between ${d.min} m and ${d.max} m up the roof.`, [input.id]);
    return { ...base, kind: input.kind, depth };
  }
  if (!(ELEMENT_ROOFS as readonly string[]).includes(input.roof)) fail("invalid-value", "A dormer roof is flat or gabled.", [input.id]);
  return { ...base, kind: "dormer", roof: input.roof };
}

export function addElement(level: Level, input: NewElement, ids: IdSource, place: FloorPlace): Level {
  if (!input || typeof input !== "object") fail("invalid-value", "Nothing to add.");
  let id = input.id;
  if (id !== undefined) {
    if (typeof id !== "string" || id.length === 0) fail("invalid-value", "An element id must be text.");
    if (ids.isTaken(id)) fail("invalid-value", "An entity with that id already exists.", [id]);
    ids.reserve(id);
  } else id = ids.next(typeof input.kind === "string" ? input.kind : "element");
  const element = normalise({ ...input, id } as ExteriorElement, place);
  return { ...level, elements: { ...level.elements, [id]: element } };
}

export function updateElement(level: Level, elementId: Id, changes: ElementChanges, place: FloorPlace): Level {
  const current = level.elements?.[elementId];
  if (!current) fail("not-found", "That element no longer exists.", [elementId]);
  if (!changes || typeof changes !== "object") fail("invalid-value", "Nothing to change.", [elementId]);
  const merged = { ...current } as Record<string, unknown>;
  if (changes.wallId !== undefined) {
    if (typeof changes.wallId !== "string" || !level.walls[changes.wallId]) fail("not-found", "That wall isn't on this floor.", [elementId]);
    merged.wallId = changes.wallId;
  }
  for (const key of ["offset", "width", "depth", "roof"] as const) if (changes[key] !== undefined && key in current) merged[key] = changes[key];
  if (current.kind === "chimney" && changes.finish !== undefined) {
    if (changes.finish === null) delete merged.finish;
    else merged.finish = changes.finish;
  }
  if (current.kind === "porch" && changes.style !== undefined) merged.style = changes.style;
  if (current.kind === "balcony" && changes.balustrade !== undefined) merged.balustrade = changes.balustrade;
  const element = normalise(merged as ExteriorElement, place);
  if (JSON.stringify(element) === JSON.stringify(current)) return level;
  return { ...level, elements: { ...level.elements, [elementId]: element } };
}

export function deleteElement(level: Level, elementId: Id): Level {
  if (!level.elements?.[elementId]) fail("not-found", "That element no longer exists.", [elementId]);
  const elements = { ...level.elements };
  delete elements[elementId];
  return withElements(withoutBalconyDoor(level, elementId), elements);
}

/** The floor with the door a balcony was made with taken out, and the window it replaced back in: a door left behind would open onto a drop. */
function withoutBalconyDoor(level: Level, elementId: Id): Level {
  const balcony = level.elements?.[elementId];
  const made = balcony?.kind === "balcony" ? balcony.door : undefined;
  const door = made && level.openings[made.id];
  if (!made || !door) return level;
  const onto = (e: ExteriorElement) => e.kind === "balcony" && e.wallId === door.wallId && e.offset < door.offset + door.width - EPS && e.offset + e.width > door.offset + EPS;
  // Still the way out to a balcony beside it.
  if (Object.values(level.elements ?? {}).some((e) => e.id !== elementId && onto(e))) return level;
  const bare = deleteOpening(level, door.id);
  if (!made.instead) return bare;
  const window = { ...made.instead, wallId: door.wallId, offset: roundToPrecision(door.offset + made.instead.offset) };
  const [from, to] = [window.offset, window.offset + window.width];
  const clear =
    openingHostIntervals(deriveLevelGeometry(bare), door.wallId).some(([a, b]) => from >= a - EPS && to <= b + EPS) &&
    window.sillHeight + window.height <= level.walls[door.wallId].height + EPS &&
    Object.values(bare.openings).every((o) => o.wallId !== door.wallId || o.offset >= to - EPS || o.offset + o.width <= from + EPS);
  return clear ? addOpening(bare, window) : bare;
}

/** The level with these elements, leaving the field off when there are none so files stay as they were. */
function withElements(level: Level, elements: Record<Id, ExteriorElement>): Level {
  if (Object.keys(elements).length) return { ...level, elements };
  const next = { ...level };
  delete next.elements;
  return next;
}

const sameLine = (a: WallAxis, b: WallAxis) => a.orientation === b.orientation && Math.abs(a.line - b.line) <= EPS;
const along = (axis: WallAxis, p: Point2) => dot(sub(p, axis.start), axis.dir);

/**
 * After the walls change, every element keeps its place in the world on its
 * wall: on the same wall if it's still outside (projected across if the wall
 * moved), else on the outside wall now on that line that holds its middle,
 * as when a wall splits. It slides along to stay on its wall, and is dropped
 * only when no outside wall there is long enough.
 */
export function followElements(previous: Level, next: Level): Level {
  const list = Object.values(next.elements ?? {});
  if (!list.length) return next;
  const before = deriveLevelGeometry(previous).axes;
  const after = deriveLevelGeometry(next).axes;
  const outside = [...after.values()].filter((a) => a.wall.role === "external");
  const elements: Record<Id, ExteriorElement> = {};
  let changed = false;
  for (const element of list) {
    const old = before.get(element.wallId);
    if (!old) {
      changed = true;
      continue;
    }
    const a = pointAtParam(old, element.offset);
    const b = pointAtParam(old, element.offset + element.width);
    const mid = pointAtParam(old, element.offset + element.width / 2);
    const same = after.get(element.wallId);
    const host =
      same && same.wall.role === "external"
        ? same
        : outside.find((axis) => sameLine(axis, old) && along(axis, mid) >= -EPS && along(axis, mid) <= axis.length + EPS);
    if (!host || host.length < element.width - EPS) {
      changed = true;
      continue;
    }
    const raw = Math.min(along(host, a), along(host, b));
    const offset = roundToPrecision(Math.min(Math.max(raw, 0), host.length - element.width));
    const moved = host.wallId !== element.wallId || Math.abs(offset - element.offset) > EPS;
    elements[element.id] = moved ? { ...element, wallId: host.wallId, offset: Math.max(offset, 0) } : element;
    changed ||= moved;
  }
  return changed ? withElements(next, elements) : next;
}

/** Checks every element and wall finish on a floor: hosted on an outside wall, within it, not clashing. */
export function validateExterior(level: Level, geometry: LevelGeometry, label: (id: Id) => string): PlanIssue[] {
  const issues: PlanIssue[] = [];
  for (const wall of Object.values(level.walls)) {
    if ((wall.finish || wall.finishColour) && wall.role !== "external") issues.push({ code: "invalid-value", message: `${label(wall.id)} is inside the house, so it has no outside finish.`, entityIds: [wall.id] });
  }
  const elements = Object.values(level.elements ?? {});
  for (const [key, element] of Object.entries(level.elements ?? {})) {
    if (element.id !== key) issues.push({ code: "invalid-structure", message: `Entity key ${key} does not match its id ${element.id}.`, entityIds: [key] });
  }
  for (const element of elements) {
    const name = label(element.id);
    const axis = geometry.axes.get(element.wallId);
    if (!axis || axis.wall.role !== "external") {
      issues.push({ code: "not-found", message: `${name} must stand against an outside wall.`, entityIds: [element.id] });
      continue;
    }
    if (element.offset < -EPS || element.offset + element.width > axis.length + EPS) {
      issues.push({ code: "opening-out-of-bounds", message: `${name} runs past the end of ${label(axis.wallId)}.`, entityIds: [element.id, axis.wallId] });
      continue;
    }
    if (inRoof(element.kind) && extensionOfWall(level, element.wallId)) {
      issues.push({ code: "invalid-value", message: `${element.kind === "dormer" ? "Dormers go" : element.kind === "solar" ? "Solar panels go" : "Rooflights go"} in the roof of the house, not an extension's.`, entityIds: [element.id] });
    }
    if (element.kind === "chimney") {
      for (const o of Object.values(level.openings)) {
        if (o.wallId !== element.wallId) continue;
        if (Math.min(o.offset + o.width, element.offset + element.width) - Math.max(o.offset, element.offset) > EPS) {
          issues.push({ code: "opening-overlap", message: `${name} would cover ${label(o.id).toLowerCase()}.`, entityIds: [element.id, o.id] });
        }
      }
    }
  }
  for (let i = 0; i < elements.length; i++) {
    for (let j = i + 1; j < elements.length; j++) {
      const [p, q] = [elements[i], elements[j]];
      if (p.wallId !== q.wallId || elementGroup(p.kind) !== elementGroup(q.kind)) continue;
      if (Math.min(p.offset + p.width, q.offset + q.width) - Math.max(p.offset, q.offset) > EPS) {
        issues.push({ code: "opening-overlap", message: `${label(p.id)} overlaps ${label(q.id).toLowerCase()}.`, entityIds: [p.id, q.id] });
      }
    }
  }
  return issues;
}
