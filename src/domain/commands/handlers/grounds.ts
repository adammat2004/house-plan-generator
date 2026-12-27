import { DRIVEWAY_SURFACES, EXTERIOR_FINISHES, GARAGE_ROOFS, GROUND_KINDS, GROUND_LABEL, GROUND_LIMITS, PATIO_SURFACES } from "../../exterior/catalog";
import { elementRect } from "../../exterior/elementRect";
import { groundRect, rectOverlap } from "../../exterior/grounds";
import { analyzeEnvelope } from "../../geometry/envelope";
import { EPS, roundToPrecision } from "../../geometry/numeric";
import { difference, polygonArea, rectToPolygon } from "../../geometry/polygons";
import type { Ground, Id, Level, NewGround } from "../../plan/types";
import type { IdSource } from "../ids";
import { fail } from "../ops";
import type { GroundChanges, PlanIssue } from "../types";

/** Patios, driveways and detached garages: what stands or lies in the garden, apart from the house. */

const SIDES = ["north", "east", "south", "west"];
/** Farther out than this it isn't in anyone's garden, m. */
const FARTHEST = 1000;
/** A patio or driveway shows at least this much from under the house, m². */
const SHOWING = 1;
const TOUCH = 1e-3;

/** A complete, normalised patio, driveway or garage, or a failure saying what's wrong with it. */
function normalise(input: Ground): Ground {
  if (!input || !(GROUND_KINDS as readonly string[]).includes(input.kind)) fail("invalid-value", "Only patios, driveways and garages go in the garden.");
  const label = GROUND_LABEL[input.kind];
  const number = (v: unknown, what: string) => {
    if (typeof v !== "number" || !Number.isFinite(v)) fail("invalid-value", `${label} ${what} must be a number.`, [input.id]);
    return roundToPrecision(v);
  };
  const within = (key: "width" | "depth") => {
    const v = number(input[key], key);
    const { min, max } = GROUND_LIMITS[input.kind][key];
    if (v < min - EPS || v > max + EPS) fail("invalid-value", `${label} ${key} must be between ${min} m and ${max} m.`, [input.id]);
    return v;
  };
  const position = { x: number(input.position?.x, "position"), y: number(input.position?.y, "position") };
  if (Math.max(Math.abs(position.x), Math.abs(position.y)) > FARTHEST) fail("invalid-value", `The ${label.toLowerCase()} is too far from the house.`, [input.id]);
  if (!SIDES.includes(input.facing)) fail("invalid-value", `${label} needs a side to face.`, [input.id]);
  const base = { id: input.id, position, facing: input.facing, width: within("width"), depth: within("depth") };
  if (input.kind === "garage") {
    if (!(GARAGE_ROOFS as readonly string[]).includes(input.roof)) fail("invalid-value", "A garage roof is gabled, hipped or flat.", [input.id]);
    if (input.finish !== undefined && !(EXTERIOR_FINISHES as readonly string[]).includes(input.finish)) fail("invalid-value", "Unknown garage finish.", [input.id]);
    return { ...base, kind: "garage", roof: input.roof, ...(input.finish ? { finish: input.finish } : {}) };
  }
  const surfaces: readonly string[] = input.kind === "patio" ? PATIO_SURFACES : DRIVEWAY_SURFACES;
  if (input.surface !== undefined && !surfaces.includes(input.surface)) fail("invalid-value", `A ${label.toLowerCase()} can't be laid in that.`, [input.id]);
  return { ...base, kind: input.kind, ...(input.surface && input.surface !== surfaces[0] ? { surface: input.surface } : {}) } as Ground;
}

/** How much of it isn't under the house, m². */
function showing(level: Level, g: Ground): number {
  const env = analyzeEnvelope(level);
  if (!env.ok) return Infinity;
  return difference(rectToPolygon(groundRect(g)), [{ outer: env.info.outsideRing, holes: [] }]).reduce((sum, p) => sum + polygonArea(p), 0);
}

/** Paving put or moved right under the house couldn't be seen or picked again. The house may still be built out over it later. */
function placed(level: Level, g: Ground): Ground {
  if (g.kind !== "garage" && showing(level, g) < SHOWING) fail("ground-clash", `The ${GROUND_LABEL[g.kind].toLowerCase()} would be hidden under the house.`, [g.id]);
  return g;
}

function withBare(level: Level, part: "patio" | "driveway", bare: boolean): Level {
  const now = level.bareGarden ?? [];
  if (now.includes(part) === bare) return level;
  const next = { ...level };
  const parts = bare ? [...now, part] : now.filter((p) => p !== part);
  if (parts.length) next.bareGarden = parts;
  else delete next.bareGarden;
  return next;
}

export function addGround(level: Level, input: NewGround, ids: IdSource): Level {
  if (!input || typeof input !== "object") fail("invalid-value", "Nothing to add.");
  let id = input.id;
  if (id !== undefined) {
    if (typeof id !== "string" || id.length === 0) fail("invalid-value", "An id must be text.");
    if (ids.isTaken(id)) fail("invalid-value", "An entity with that id already exists.", [id]);
    ids.reserve(id);
  } else id = ids.next(typeof input.kind === "string" ? input.kind : "ground");
  return { ...level, grounds: { ...level.grounds, [id]: placed(level, normalise({ ...input, id } as Ground)) } };
}

export function updateGround(level: Level, groundId: Id, changes: GroundChanges): Level {
  const current = level.grounds?.[groundId];
  if (!current) fail("not-found", "That's no longer in the garden.", [groundId]);
  if (!changes || typeof changes !== "object") fail("invalid-value", "Nothing to change.", [groundId]);
  const merged = { ...current } as Record<string, unknown>;
  for (const key of ["position", "facing", "width", "depth"] as const) if (changes[key] !== undefined) merged[key] = changes[key];
  if (current.kind === "garage") {
    if (changes.roof !== undefined) merged.roof = changes.roof;
    if (changes.finish === null) delete merged.finish;
    else if (changes.finish !== undefined) merged.finish = changes.finish;
  } else if (changes.surface !== undefined) merged.surface = changes.surface;
  const next = normalise(merged as Ground);
  if (JSON.stringify(next) === JSON.stringify(normalise(current))) return level;
  return { ...level, grounds: { ...level.grounds, [groundId]: placed(level, next) } };
}

/** Takes one away. With the last patio or driveway goes the one the garden would be drawn with in its place. */
export function deleteGround(level: Level, groundId: Id): Level {
  const current = level.grounds?.[groundId];
  if (!current) fail("not-found", "That's no longer in the garden.", [groundId]);
  const grounds = { ...level.grounds };
  delete grounds[groundId];
  const next = { ...level, grounds };
  if (!Object.keys(grounds).length) delete (next as Partial<Level>).grounds;
  if (current.kind === "garage" || Object.values(grounds).some((g) => g.kind === current.kind)) return next;
  return withBare(next, current.kind, true);
}

export function setBareGarden(level: Level, part: "patio" | "driveway", bare: boolean): Level {
  if (part !== "patio" && part !== "driveway") fail("invalid-value", "Only the terrace and the drive can be taken away.");
  return withBare(level, part, !!bare);
}

/** Garages stand clear of the house, of what's on its walls and of each other; paving may run up to and under any of them. */
export function validateGrounds(level: Level, label: (id: Id) => string): PlanIssue[] {
  const all = Object.values(level.grounds ?? {});
  if (!all.length) return [];
  const issues: PlanIssue[] = [];
  const garages = all.filter((g) => g.kind === "garage");
  for (const g of garages) {
    const rect = groundRect(g);
    if (showing(level, g) < g.width * g.depth - TOUCH) issues.push({ code: "ground-clash", message: `The ${label(g.id).toLowerCase()} and the house would run into each other.`, entityIds: [g.id] });
    for (const e of Object.values(level.elements ?? {})) {
      const other = elementRect(level, e);
      if (other && rectOverlap(rect, other) > TOUCH) issues.push({ code: "ground-clash", message: `The ${label(g.id).toLowerCase()} and the ${label(e.id).toLowerCase()} would run into each other.`, entityIds: [g.id, e.id] });
    }
  }
  garages.forEach((a, i) => {
    for (const b of garages.slice(i + 1)) if (rectOverlap(groundRect(a), groundRect(b)) > TOUCH) issues.push({ code: "ground-clash", message: "The two garages would run into each other.", entityIds: [a.id, b.id] });
  });
  return issues;
}
