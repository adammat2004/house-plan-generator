import { z } from "zod";
import { applyCommand, type PlanCommand } from "../commands";
import { ELEMENT_LABEL, BAY, inRoof, PORCH_STYLE_SIZE, PORCH_STYLES, WINDOW_SHAPE_LABEL, WINDOW_SHAPES, elementGroup, ELEMENT_LIMITS, ELEMENT_ROOFS, EXTENSION_LIMITS, EXTERIOR_FINISH_LABEL, EXTERIOR_FINISHES, ROOF_FINISHES, SECTION_ROOF_FINISHES, SECTION_ROOF_FORMS, SECTION_ROOF_LABEL, takesWallColour, WALL_COLOURS, WINDOW_STYLE_LABEL, WINDOW_STYLES } from "../exterior/catalog";
import { balconyCommands } from "../exterior/balcony";
import { raiseExtension } from "../design/extensionStoreys";
import { LIMITS } from "../plan/defaults";
import { storeysWord } from "../plan/levels";
import { extensionById, extensionParts, extensionReach, extensionSetback, extensionStoreys, extensionWallIds, storeysOf, wingsOf } from "../exterior/extensions";
import { newlyHidden } from "../exterior/hidden";
import { compassSide, rearSideOf, ridgeAlongX, ridgeAxis } from "../exterior/facing";
import { shapeChanges } from "../exterior/windowShape";
import { deriveLevelGeometry } from "../geometry/derive";
import { analyzeEnvelope, type EnvelopeSide } from "../geometry/envelope";
import { roundToPrecision } from "../geometry/numeric";
import { storeyName } from "../plan/levels";
import type { Balcony, ElementKind, Id, Level, NewElement, PlanDocument, SectionRoof } from "../plan/types";
import type { Appearance } from "../project/schema";
import { darkRooms } from "./garage";
import { withKnockOns } from "./knockOns";
import type { AgentTool, ToolOutcome } from "./types";

/**
 * The assistant's exterior tools: wall finishes, window styles, porches,
 * chimneys, dormers, solar panels, rooflights, extensions and the roofs of wings. Like the plan tools they name sides and floors,
 * never coordinates (except to fill a rectangle the user drew, whose
 * measurements come in the summary), and run the domain's own commands.
 */

const SIDES = ["north", "south", "east", "west"] as const;
export const sideSchema = z.enum(SIDES).describe("A side of the house as drawn on the plan: north is the top, south the bottom, east the right, west the left.");
export const floorSchema = z.number().int().min(0).max(2).describe("0 is the ground floor, 1 the first floor, 2 the second.");

const fail = (code: string, message: string): ToolOutcome => ({ ok: false, code, message });
export const round1 = (v: number) => Math.round(v * 10) / 10;
export const m = (v: number) => v.toFixed(1);
function tool<S extends z.ZodType>(definition: AgentTool<S>): AgentTool {
  return definition as unknown as AgentTool;
}

export type Ran = { ok: true; kind?: undefined; document: PlanDocument } | Extract<ToolOutcome, { ok: false }>;

export function runAll(document: PlanDocument, commands: PlanCommand[], prefix: string): Ran {
  let current = document;
  for (const [i, command] of commands.entries()) {
    const result = applyCommand(current, { ...command, idPrefix: `${prefix}c${i}-` });
    if (!result.ok) return { ok: false, code: result.issues[0]?.code ?? "invalid", message: result.issues.map((issue) => issue.message).join(" ") };
    current = result.document;
  }
  return { ok: true, document: current };
}

/** The front: the side away from the garden when one is marked, else south (the bottom of the plan). */
export const frontSide = (level: Level): EnvelopeSide => compassSide("front", rearSideOf(level));

/** Outside walls of a floor facing a side (or every outside wall), longest first. */
export function wallsFacing(level: Level, side: EnvelopeSide | undefined): Id[] {
  const env = analyzeEnvelope(level);
  if (!env.ok) return [];
  const axes = deriveLevelGeometry(level).axes;
  const ids = side ? env.info.wallsFacing[side] : level.envelope.wallIds;
  return [...ids].sort((a, b) => (axes.get(b)?.length ?? 0) - (axes.get(a)?.length ?? 0));
}

/** Where something `width` wide fits on a wall, centred on `centre` or as near as it can be, clear of `taken`. */
export function fitOn(length: number, width: number, centre: number, taken: Array<readonly [number, number]>): number | null {
  for (let step = 0; step <= length; step += 0.1) {
    for (const raw of [centre - width / 2 + step, centre - width / 2 - step]) {
      const o = roundToPrecision(Math.max(0, Math.min(raw, length - width)));
      if (o >= 0 && taken.every(([a, b]) => o + width <= a + 1e-6 || o >= b - 1e-6)) return o;
    }
  }
  return null;
}

const floorsOf = (document: PlanDocument, floor: number | undefined) => (floor === undefined ? document.levels : document.levels[floor] ? [document.levels[floor]] : []);

const setWallFinish = tool({
  name: "set_wall_finish",
  description:
    "Face outside walls with a finish (render, brick, timber cladding, weatherboard, stone, limestone, black charred timber, standing-seam metal, bare concrete...), optionally only one side of the house and/or one floor, so different wings or storeys can differ. A colour applies only to white_render, dark_render, painted_brick and weatherboard (painted lap siding). finish 'house' puts walls back to the house's overall look.",
  input: z.object({
    finish: z.enum([...EXTERIOR_FINISHES, "house"]),
    colour: z.enum(WALL_COLOURS).optional(),
    side: sideSchema.optional(),
    floor: floorSchema.optional(),
  }),
  run({ document, idPrefix }, { finish, colour, side, floor }) {
    if (colour && (finish === "house" || !takesWallColour(finish))) return fail("invalid", "Only render, painted brick and weatherboard take a colour.");
    const levels = floorsOf(document, floor);
    if (!levels.length) return fail("not-found", "The house doesn't have that floor.");
    const commands: PlanCommand[] = levels
      .map((level) => ({ level, ids: wallsFacing(level, side) }))
      .filter((x) => x.ids.length)
      .map(({ ids }) => ({ type: "setWallFinish", wallIds: ids, finish: finish === "house" ? null : finish, colour: colour ?? null }));
    if (!commands.length) return fail("not-found", `No outside walls face ${side}.`);
    const result = runAll(document, commands, idPrefix);
    if (!result.ok) return result;
    const where = [side ? `the ${side} side` : "every outside wall", floor !== undefined ? `on the ${storeyName(floor).toLowerCase()}` : ""].filter(Boolean).join(" ");
    const what = finish === "house" ? "the house's own finish" : `${colour ? `${colour.replace("_", " ")} ` : ""}${EXTERIOR_FINISH_LABEL[finish].toLowerCase()}`;
    return { ok: true, kind: "change", document: result.document, summary: `Faced ${where} in ${what}.`, roomIds: [] };
  },
});

const setWindowStyle = tool({
  name: "set_window_style",
  description: "Change how windows are divided (casement, sash, picture, a slim steel grid, or tall panes side by side), their shape (square, arched or round) and whether they have shutters, for every window or only those on one side and/or floor. Or one window, by its id.",
  input: z.object({ style: z.enum(WINDOW_STYLES).optional(), shape: z.enum(["square", ...WINDOW_SHAPES]).optional().describe("Round makes each as tall as it is wide. Bays stay square."), shutters: z.boolean().optional(), windowId: z.string().min(1).optional(), side: sideSchema.optional(), floor: floorSchema.optional() }),
  run({ document, idPrefix }, { style, shape, shutters, windowId, side, floor }) {
    if (style === undefined && shutters === undefined && shape === undefined) return fail("invalid", "Give a style, a shape or shutters.");
    const commands: PlanCommand[] = [];
    for (const level of floorsOf(document, floor)) {
      const walls = new Set(wallsFacing(level, side));
      for (const o of Object.values(level.openings)) {
        if (o.kind !== "window" || !walls.has(o.wallId) || (windowId && o.id !== windowId)) continue;
        const shaped = shape && !o.bay ? shapeChanges(o, shape === "square" ? null : shape) : {};
        commands.push({ type: "updateOpening", openingId: o.id, changes: { ...(style ? { style: style === "casement" ? null : style } : {}), ...(shutters !== undefined ? { shutters: shutters || null } : {}), ...shaped } });
      }
    }
    if (!commands.length) return fail("not-found", "There are no outside windows there.");
    const result = runAll(document, commands, idPrefix);
    if (!result.ok) return result;
    const parts = [style ? `${WINDOW_STYLE_LABEL[style].toLowerCase()} glazing` : "", shape ? (shape === "square" ? "square heads" : `${WINDOW_SHAPE_LABEL[shape].toLowerCase()} shapes`) : "", shutters === undefined ? "" : shutters ? "shutters" : "no shutters"].filter(Boolean).join(" and ");
    return { ok: true, kind: "change", document: result.document, summary: `Gave ${commands.length} window${commands.length > 1 ? "s" : ""} ${parts}.`, roomIds: [] };
  },
});

/** Adds one element to the best wall facing a side, or fails saying why. */
/** Where a porch came to stand by its door: near a corner it can't be centred on it. */
function whereOverDoor(door: { offset: number; width: number }, offset: number, width: number): string {
  const off = Math.abs(offset + width / 2 - (door.offset + door.width / 2));
  if (off < 0.15) return ", centred over the door";
  if (door.offset >= offset - 1e-6 && door.offset + door.width <= offset + width + 1e-6) return `, over the door but not centred on it: the door is ${m(off)} m to one side of its middle`;
  return ", beside the door and not over it";
}

export function addOn(document: PlanDocument, idPrefix: string, levelIndex: number, kind: ElementKind, side: EnvelopeSide, make: (wallId: Id, offset: number) => NewElement, width: number, onDoor: boolean): ToolOutcome {
  const level = document.levels[levelIndex];
  const axes = deriveLevelGeometry(level).axes;
  // The wall with the door first, and an extension's own walls last.
  const extended = extensionWallIds(level);
  const doorOn = (id: Id) => Object.values(level.openings).find((o) => o.wallId === id && o.kind === "door" && !o.garage);
  const rank = (id: Id) => (extended.has(id) ? 2 : 0) + (onDoor && !doorOn(id) ? 1 : 0);
  for (const wallId of [...wallsFacing(level, side)].sort((a, b) => rank(a) - rank(b))) {
    const axis = axes.get(wallId)!;
    if (axis.length < width - 1e-6) continue;
    const taken: Array<readonly [number, number]> = Object.values(level.elements ?? {})
      .filter((e) => e.wallId === wallId && elementGroup(e.kind) === elementGroup(kind))
      .map((e) => [e.offset, e.offset + e.width] as const);
    if (kind === "chimney") for (const o of Object.values(level.openings)) if (o.wallId === wallId) taken.push([o.offset, o.offset + o.width]);
    const door = onDoor ? doorOn(wallId) : undefined;
    const offset = fitOn(axis.length, width, door ? door.offset + door.width / 2 : axis.length / 2, taken);
    if (offset === null) continue;
    const result = runAll(document, [{ type: "addElement", levelId: level.id, element: make(wallId, offset) }], idPrefix);
    if (!result.ok) return result;
    return { ok: true, kind: "change", document: result.document, summary: `Added a ${m(width)} m ${ELEMENT_LABEL[kind].toLowerCase()} on the ${side} side${door ? whereOverDoor(door, offset, width) : ""}.`, roomIds: [] };
  }
  return fail("no-space", `There's no free stretch of wall on the ${side} side for a ${m(width)} m ${ELEMENT_LABEL[kind].toLowerCase()}.`);
}

export const PORCH_WORDS = "posts: slim posts, the usual; columns: round classical columns; portico: grand columns the full height of the house under a pediment, for a mansion; canopy: a slab over the door with no posts; veranda: a timber deck along the wall under a low sloping roof, for a chalet, lodge or Japanese house.";

const addPorch = tool({
  name: "add_porch",
  description: "Add a porch, from a simple canopy to a grand columned portico, on the ground floor, centred over the outside door on that side when there is one and the wall has the space either side of it; the result says when it isn't centred. The side defaults to the front of the house.",
  input: z.object({
    side: sideSchema.optional(),
    widthM: z.number().min(ELEMENT_LIMITS.porch.width.min).max(ELEMENT_LIMITS.porch.width.max).optional(),
    depthM: z.number().min(ELEMENT_LIMITS.porch.depth.min).max(ELEMENT_LIMITS.porch.depth.max).optional(),
    style: z.enum(PORCH_STYLES).optional().describe(PORCH_WORDS),
    roof: z.enum(ELEMENT_ROOFS).optional(),
    withoutDoor: z.boolean().optional().describe("True only when the user wants a porch or veranda where there's no door."),
  }),
  run({ document, idPrefix }, { side, widthM, depthM, style, roof, withoutDoor }) {
    const usual = style && PORCH_STYLE_SIZE[style];
    const width = widthM ?? usual?.width ?? ELEMENT_LIMITS.porch.width.default;
    const ground = document.levels[0];
    const s = side ?? frontSide(ground);
    if (!withoutDoor) {
      const withDoors = SIDES.filter((x) => wallsFacing(ground, x).some((id) => Object.values(ground.openings).some((o) => o.wallId === id && o.kind === "door" && !o.garage)));
      if (!withDoors.includes(s)) return fail("no-door", `There's no outside door on the ${s} side for a porch to shelter. ${withDoors.length ? `The outside doors are on the ${withDoors.join(" and ")}.` : "The house has no outside door."} Put the porch there, or add a door on the ${s} side first with add_door from a hall, kitchen or living space. Pass withoutDoor only when the user wants a porch there with no door.`);
    }
    const longest = Math.max(0, ...wallsFacing(ground, s).map((id) => deriveLevelGeometry(ground).axes.get(id)!.length));
    // A portico narrower than usual on a narrow house, rather than none.
    const fits = widthM ? width : Math.max(ELEMENT_LIMITS.porch.width.min, Math.min(width, Math.floor(longest * 10) / 10));
    return addOn(document, idPrefix, 0, "porch", s, (wallId, offset) => ({ kind: "porch", wallId, offset, width: fits, depth: depthM ?? usual?.depth ?? ELEMENT_LIMITS.porch.depth.default, roof: roof ?? (style === "canopy" || style === "veranda" ? "flat" : "gabled"), ...(style && style !== "posts" ? { style } : {}) }), fits, true);
  },
});

const addChimney = tool({
  name: "add_chimney",
  description: "Add a chimney stack built against an outside wall on one side, rising clear of the roof. It can't cover a window or door.",
  input: z.object({ side: sideSchema, widthM: z.number().min(ELEMENT_LIMITS.chimney.width.min).max(ELEMENT_LIMITS.chimney.width.max).optional(), finish: z.enum(EXTERIOR_FINISHES).optional() }),
  run({ document, idPrefix }, { side, widthM, finish }) {
    const width = widthM ?? ELEMENT_LIMITS.chimney.width.default;
    return addOn(document, idPrefix, 0, "chimney", side, (wallId, offset) => ({ kind: "chimney", wallId, offset, width, depth: ELEMENT_LIMITS.chimney.depth.default, ...(finish && finish !== "brick" ? { finish } : {}) }), width, false);
  },
});

const addDormers = tool({
  name: "add_dormers",
  description: "Add dormer windows in the roof above the top floor on one side, spaced evenly. Dormers only show on a hipped or gabled roof, above an eave (not on a gable end).",
  input: z.object({ side: sideSchema, count: z.number().int().min(1).max(4).optional(), widthM: z.number().min(ELEMENT_LIMITS.dormer.width.min).max(ELEMENT_LIMITS.dormer.width.max).optional(), roof: z.enum(ELEMENT_ROOFS).optional() }),
  run({ document, idPrefix, appearance }, { side, count, widthM, roof }) {
    if (appearance.roofForm !== "hipped" && appearance.roofForm !== "gabled") return fail("no-slope", "The roof is flat, and dormers need a slope. Give the house a hipped or gabled roof first.");
    // A shaped house has slopes and gables on the same side, so only a plain rectangle can be told from its side alone.
    const top = analyzeEnvelope(document.levels[document.levels.length - 1]);
    if (top.ok && top.info.edges.length === 4 && gableEnd(document, appearance, side)) return fail("no-slope", `The ${side} side is a gable end, with no roof slope to hold dormers. Put them on ${side === "north" || side === "south" ? "the east or west" : "the north or south"} side, or turn the gables.`);
    return addDormersOn(document, idPrefix, side, count ?? 1, widthM ?? ELEMENT_LIMITS.dormer.width.default, roof ?? "gabled");
  },
});

const addToRoof = tool({
  name: "add_to_roof",
  description: "Lay solar panels or rooflights in the roof over the top floor, on one side of the house, up the slope from the wall there. Both also stand on a flat roof. Solar defaults to the sunniest slope that has room; rooflights can be several, spaced evenly.",
  input: z.object({
    what: z.enum(["solar", "rooflight"]),
    side: sideSchema.optional(),
    count: z.number().int().min(1).max(6).optional().describe("How many rooflights."),
    widthM: z.number().min(0.5).max(ELEMENT_LIMITS.solar.width.max).optional().describe("Along the wall: a panel is about 1.05 m wide, so 4.3 is four across."),
    depthM: z.number().min(0.6).max(ELEMENT_LIMITS.solar.depth.max).optional().describe("Up the slope: a panel is about 1.75 m, so 3.6 is two rows."),
  }),
  run({ document, idPrefix, appearance }, { what, side, count, widthM, depthM }) {
    const limits = ELEMENT_LIMITS[what];
    const clampTo = (v: number, l: { min: number; max: number }) => Math.min(Math.max(v, l.min), l.max);
    const [asked, depth] = [clampTo(widthM ?? limits.width.default, limits.width), clampTo(depthM ?? limits.depth.default, limits.depth)];
    const n = what === "rooflight" ? (count ?? 1) : 1;
    const level = document.levels[document.levels.length - 1];
    const top = analyzeEnvelope(level);
    const plain = top.ok && top.info.edges.length === 4;
    const sloped = (s: EnvelopeSide) => appearance.roofForm !== "gabled" || !plain || !gableEnd(document, appearance, s);
    if (side && !sloped(side)) return fail("no-slope", `The ${side} side is a gable end, with no roof slope. Use the ${side === "north" || side === "south" ? "east or west" : "north or south"} side.`);
    // The plan's bottom is south, where panels get the most sun; rooflights look best kept off the street.
    const front = frontSide(level);
    const order: EnvelopeSide[] = side ? [side] : what === "solar" ? ["south", "west", "east", "north"] : [...SIDES].sort((a, b) => Number(a === front) - Number(b === front));
    const extended = extensionWallIds(level);
    const axes = deriveLevelGeometry(level).axes;
    for (const s of order.filter(sloped))
      for (const wallId of wallsFacing(level, s).filter((id) => !extended.has(id))) {
        const length = axes.get(wallId)!.length;
        const taken: Array<readonly [number, number]> = Object.values(level.elements ?? {})
          .filter((e) => e.wallId === wallId && inRoof(e.kind))
          .map((e) => [e.offset, e.offset + e.width] as const);
        // Clear of a hip's slant at each corner, narrower where the wall is short.
        const width = what === "solar" && !widthM ? Math.min(asked, Math.max(limits.width.min, length - 3)) : asked;
        const commands: PlanCommand[] = [];
        for (let i = 0; i < n; i++) {
          const offset = length < width ? null : fitOn(length, width, (length * (i + 1)) / (n + 1), taken);
          if (offset === null) break;
          taken.push([offset, offset + width]);
          commands.push({ type: "addElement", levelId: level.id, element: { kind: what, wallId, offset, width, depth } });
        }
        if (commands.length < n) continue;
        const result = runAll(document, commands, idPrefix);
        if (!result.ok) return result;
        const name = what === "solar" ? `${m(width)} m of solar panels` : n > 1 ? `${n} rooflights` : `a ${m(width)} m rooflight`;
        return { ok: true, kind: "change", document: result.document, summary: `Added ${name} on the ${s} side of the roof.`, roomIds: [] };
      }
    return fail("no-space", `There's no clear stretch of roof${side ? ` on the ${side} side` : ""} for ${what === "solar" ? "solar panels" : "that"}.`);
  },
});

/** Whether a side of the main roof is a gable end, where a dormer wouldn't show. */
export function gableEnd(document: PlanDocument, look: Pick<Appearance, "roofForm" | "gableFacing">, side: EnvelopeSide): boolean {
  const top = analyzeEnvelope(document.levels[document.levels.length - 1]);
  if (look.roofForm !== "gabled" || !top.ok) return false;
  const alongX = ridgeAlongX(top.info.width, top.info.depth, look.gableFacing ? ridgeAxis(look.gableFacing, rearSideOf(document.levels[0])) : undefined);
  return (side === "east" || side === "west") === alongX;
}

/** Adds `n` dormers spaced evenly along the longest wall facing a side of the top floor. */
export function addDormersOn(document: PlanDocument, idPrefix: string, side: EnvelopeSide, n: number, width: number, roof: (typeof ELEMENT_ROOFS)[number]): ToolOutcome {
  const level = document.levels[document.levels.length - 1];
  const extended = extensionWallIds(level);
  const wallId = wallsFacing(level, side).find((id) => !extended.has(id));
  if (!wallId) return fail("not-found", `No outside wall faces ${side}.`);
  const axis = deriveLevelGeometry(level).axes.get(wallId)!;
  const gap = (axis.length - n * width) / (n + 1);
  if (gap < 0.6) return fail("no-space", `The ${side} wall is ${m(axis.length)} m long, too short for ${n} dormer${n > 1 ? "s" : ""} ${m(width)} m wide.`);
  const commands: PlanCommand[] = Array.from({ length: n }, (_, i) => ({
    type: "addElement" as const,
    levelId: level.id,
    element: { kind: "dormer" as const, wallId, offset: roundToPrecision(gap + i * (width + gap)), width, roof },
  }));
  const result = runAll(document, commands, idPrefix);
  if (!result.ok) return result;
  return { ok: true, kind: "change", document: result.document, summary: `Added ${n} ${m(width)} m dormer${n > 1 ? "s" : ""} on the ${side} side of the roof.`, roomIds: [] };
}

/**
 * Fills a rectangle the user drew on an outside wall (workingOn.markedOnWall
 * in the summary): a window of exactly that size, a door standing on the
 * floor, a porch or chimney as wide as it, or a balcony.
 */
const fillMarkedArea = tool({
  name: "fill_marked_area",
  description:
    "Put something in the rectangle the user drew on an outside wall (workingOn.markedOnWall in the summary; copy its wallId and measurements). A window takes the rectangle exactly; a door stands on the floor and is as tall as the rectangle's top; a porch or chimney (ground floor only) or a balcony (upper floors only) is as wide as it. Use this when the user says 'here' or 'this area' after marking the wall.",
  input: z.object({
    wallId: z.string().min(1),
    fromM: z.number().min(0),
    toM: z.number().min(0),
    bottomM: z.number().min(0),
    topM: z.number().min(0),
    what: z.enum(["window", "bay_window", "door", "garage_door", "porch", "chimney", "balcony"]),
    style: z.enum(WINDOW_STYLES).optional().describe("For a window: how it's divided."),
  }),
  run({ document, idPrefix }, { wallId, fromM, toM, bottomM, topM, what, style }) {
    const level = document.levels.find((l) => l.walls[wallId]);
    if (!level || level.walls[wallId].role !== "external") return fail("not-found", `There is no outside wall with id "${wallId}".`);
    const width = roundToPrecision(toM - fromM);
    if (width < 0.3 || topM - bottomM < 0.3) return fail("too-small", "The marked area is too small for that.");
    if (what === "balcony") {
      const { min, max } = ELEMENT_LIMITS.balcony.width;
      const w = Math.min(Math.max(width, min), max);
      const made = balconyCommands(document, { kind: "balcony", wallId, offset: roundToPrecision(Math.max(0, fromM + (width - w) / 2)), width: w, depth: ELEMENT_LIMITS.balcony.depth.default }, `${idPrefix}mark`);
      if (typeof made === "string") return fail("no-space", made);
      const result = runAll(document, made.commands, idPrefix);
      if (!result.ok) return result;
      return { ok: true, kind: "change", document: result.document, summary: `Put a ${m(w)} m balcony in the marked area${made.note}.`, roomIds: [] };
    }
    let command: PlanCommand;
    if (what === "bay_window") {
      const w = Math.max(width, BAY.width.min);
      command = { type: "addOpening", opening: { id: `${idPrefix}mark`, kind: "window", wallId, offset: roundToPrecision(Math.max(0, fromM + (width - w) / 2)), width: w, height: roundToPrecision(topM - bottomM), sillHeight: roundToPrecision(bottomM), bay: true, ...(style && style !== "casement" ? { style } : {}) } };
    } else if (what === "garage_door") {
      command = { type: "addOpening", opening: { id: `${idPrefix}mark`, kind: "door", wallId, offset: roundToPrecision(fromM), width, height: roundToPrecision(Math.max(topM, 1.9)), hinge: "start", swingSide: "left", garage: true } };
    } else if (what === "window") {
      command = { type: "addOpening", opening: { id: `${idPrefix}mark`, kind: "window", wallId, offset: roundToPrecision(fromM), width, height: roundToPrecision(topM - bottomM), sillHeight: roundToPrecision(bottomM), ...(style && style !== "casement" ? { style } : {}) } };
    } else if (what === "door") {
      command = { type: "addOpening", opening: { id: `${idPrefix}mark`, kind: "door", wallId, offset: roundToPrecision(fromM), width, height: roundToPrecision(Math.max(topM, 1.9)), hinge: "start", swingSide: "left" } };
    } else {
      const limits = ELEMENT_LIMITS[what].width;
      const w = Math.min(Math.max(width, limits.min), limits.max);
      const offset = roundToPrecision(Math.max(0, fromM + (width - w) / 2));
      command = { type: "addElement", element: what === "porch" ? { kind: "porch", wallId, offset, width: w, depth: ELEMENT_LIMITS.porch.depth.default, roof: "gabled" } : { kind: "chimney", wallId, offset, width: w, depth: ELEMENT_LIMITS.chimney.depth.default } };
    }
    const result = runAll(document, [command], idPrefix);
    if (!result.ok) return result;
    return { ok: true, kind: "change", document: result.document, summary: `Put a ${m(width)} m ${what.replace("_", " ")} in the marked area.`, roomIds: [] };
  },
});

/** What went or came back in the wall with a balcony that was removed. */
function doorGone(before: Level, after: PlanDocument, { door }: Balcony): string {
  const now = after.levels.find((l) => l.id === before.id)!.openings;
  if (!door || !before.openings[door.id] || now[door.id]) return "";
  return door.instead && now[door.instead.id] ? " and its door, and put the window back" : " and its door";
}

const removeElement = tool({
  name: "remove_exterior_element",
  description: "Remove a porch, chimney, dormer, balcony, solar panels or a rooflight by its id (listed under each floor's exterior in the plan summary).",
  input: z.object({ elementId: z.string().min(1) }),
  run({ document, idPrefix }, { elementId }) {
    const level = document.levels.find((l) => l.elements?.[elementId]);
    const element = level?.elements?.[elementId];
    if (!level || !element) return fail("not-found", `There is nothing on the house with id "${elementId}".`);
    const result = runAll(document, [{ type: "deleteElement", elementId }], idPrefix);
    if (!result.ok) return result;
    return { ok: true, kind: "change", document: result.document, summary: `Removed the ${ELEMENT_LABEL[element.kind].toLowerCase()}${element.kind === "balcony" ? doorGone(level, result.document, element) : ""}.`, roomIds: [] };
  },
});

const lengthSchema = (l: { min: number; max: number }) => z.number().min(l.min).max(l.max).optional();
const sectionRoofInput = {
  roof: z.enum(SECTION_ROOF_FORMS).optional().describe("flat, lean_to (one slope down from the house), gabled or hipped."),
  pitch: z.number().min(5).max(50).optional().describe("Degrees; leave out for the usual pitch."),
  covering: z.enum(ROOF_FINISHES).optional().describe("Membrane only lies flat; slate, tile, shingle and thatch only slope; living (planted) only lies flat; zinc and copper do both. Leave out to match the house."),
};
/** A section's roof as asked for, on top of what it has; a covering that can't go on the shape is refused rather than dropped. */
function sectionRoof(now: SectionRoof, ask: { roof?: SectionRoof["form"]; pitch?: number; covering?: SectionRoof["finish"] }): SectionRoof | string {
  const form = ask.roof ?? now.form;
  const kept = now.finish && SECTION_ROOF_FINISHES[form].includes(now.finish) ? now.finish : undefined;
  if (ask.covering && !SECTION_ROOF_FINISHES[form].includes(ask.covering)) return `A ${SECTION_ROOF_LABEL[form].toLowerCase()} roof can be covered in ${SECTION_ROOF_FINISHES[form].join(", ")}.`;
  if (ask.pitch !== undefined && form === "flat") return "A flat roof has no pitch.";
  const pitch = ask.pitch ?? (form === now.form ? now.pitch : undefined);
  const finish = ask.covering ?? kept;
  return { form, ...(pitch !== undefined ? { pitch } : {}), ...(finish ? { finish } : {}) };
}
export const place = z.enum(["left", "centre", "right"]).describe("Where along the wall, seen from outside facing it.");
const offsetFor = (where: "left" | "centre" | "right", min: number, max: number, width: number) => roundToPrecision(where === "left" ? min : where === "right" ? max - width : (min + max - width) / 2);
const sizeWords = (document: PlanDocument, id: Id) => {
  const x = extensionById(document.levels[0], id)!;
  const storeys = storeysOf(document, id);
  return `${m(x.width)} × ${m(x.depth)} m${storeys > 1 ? `, ${storeysWord(storeys)}` : ""}`;
};
const storeysInput = z.number().int().min(1).max(LIMITS.maxLevels).optional();

/** What the extension put out of sight, for the assistant to pass on. */
const hiddenNote = (before: PlanDocument, after: PlanDocument) => {
  const hidden = newlyHidden(before, after);
  return hidden ? ` ${hidden}` : "";
};

const tooTall = (document: PlanDocument) => `The house is ${storeysWord(document.levels.length)}, and an extension can't be taller than the house. Add a floor to the house first (add_floor) if the user wants one.`;

const addExtensionTool = tool({
  name: "add_extension",
  description:
    "Build an extension standing out from an outside wall of the ground floor: a new room on each of its storeys, open to the house through a door, with its own glazing and its own roof. It can have as many storeys as the house has floors above ground (one unless asked); the rooms upstairs are fitted to the landing or the room they open off, and the summary says how. Doors, windows and porches it covers on the house come back if it's moved or removed.",
  input: z.object({ side: sideSchema, widthM: lengthSchema(EXTENSION_LIMITS.width), depthM: lengthSchema(EXTENSION_LIMITS.depth), heightM: lengthSchema(EXTENSION_LIMITS.height).describe("From its top storey's floor to the top of its walls; the house's ceiling height if left out."), storeys: storeysInput.describe("How many floors it has; 2 for a two-storey (double-storey) extension."), place: place.optional(), ...sectionRoofInput, finish: z.enum(EXTERIOR_FINISHES).optional().describe("Its walls, when not the house's own.") }),
  run({ document, idPrefix }, { side, widthM, depthM, heightM, storeys = 1, place: where, finish, ...ask }) {
    const ground = document.levels[0];
    if (storeys > document.levels.length) return fail("no-space", tooTall(document));
    const roof = sectionRoof({ form: "flat" }, ask);
    if (typeof roof === "string") return fail("invalid", roof);
    const own = extensionWallIds(ground);
    const axes = deriveLevelGeometry(ground).axes;
    let why = `No outside wall faces ${side}.`;
    for (const wallId of wallsFacing(ground, side)) {
      if (own.has(wallId)) continue;
      const axis = axes.get(wallId)!;
      const gap = extensionSetback(axis.wall.thickness) - axis.wall.thickness / 2;
      const width = widthM ?? Math.max(EXTENSION_LIMITS.width.min, Math.min(EXTENSION_LIMITS.width.default, axis.length - 2 * gap));
      const id = `${idPrefix}extension`;
      const dark = darkRooms(ground);
      // In the middle, unless that would cover some room's only window and an end of the wall wouldn't.
      const tried = (where ? [where] : (["centre", "left", "right"] as const)).map((at) => {
        const result = runAll(document, [{ type: "addExtension", extension: { id, wallId, width: roundToPrecision(width), offset: offsetFor(at, gap, axis.length - gap, width), roof, ...(depthM ? { depth: depthM } : {}), ...(heightM && storeys === 1 ? { height: heightM } : {}), ...(finish ? { finish } : {}) } }], idPrefix);
        return { result, darkened: result.ok ? [...darkRooms(result.document.levels[0])].filter((r) => !dark.has(r)).length : Infinity };
      });
      const { result } = tried.reduce((best, x) => (x.darkened < best.darkened ? x : best));
      if (!result.ok) {
        why = result.message;
        continue;
      }
      const raised = storeys > 1 ? raiseExtension(result.document, id, storeys, `${idPrefix}up`, heightM ? { height: heightM } : {}) : null;
      if (raised && !raised.ok) {
        why = raised.issues[0].message;
        continue;
      }
      const made = raised?.document ?? result.document;
      return { ok: true, kind: "change", document: made, summary: `Added a ${sizeWords(made, id)} extension on the ${side} side with a ${SECTION_ROOF_LABEL[roof.form].toLowerCase()} roof.${raised ? ` ${raised.text}` : ""}${hiddenNote(document, made)}`, roomIds: extensionStoreys(made, id).map((x) => x.extension.roomId) };
    }
    return fail("no-space", why);
  },
});

const updateExtensionTool = tool({
  name: "update_extension",
  description: "Resize an extension, slide it along its wall, move it to another side of the house, give it more or fewer storeys, or change its roof or its walls' finish. Every storey moves and resizes together. Takes its id from the ground floor's outside in the summary. Only give what should change.",
  input: z.object({ extensionId: z.string().min(1), widthM: lengthSchema(EXTENSION_LIMITS.width), depthM: lengthSchema(EXTENSION_LIMITS.depth), heightM: lengthSchema(EXTENSION_LIMITS.height).describe("Of its top storey's walls."), storeys: storeysInput.describe("How many floors it should have, up to the house's own; taking one off takes its room."), side: sideSchema.optional(), place: place.optional(), ...sectionRoofInput, finish: z.enum([...EXTERIOR_FINISHES, "house"]).optional() }),
  run({ document, idPrefix }, { extensionId, widthM, depthM, heightM, storeys, side, place: where, finish, ...ask }) {
    const ground = document.levels[0];
    const all = extensionStoreys(document, extensionId);
    const x = all[0];
    if (storeys && storeys > document.levels.length) return fail("no-space", tooTall(document));
    if (!x) return fail("not-found", `There is no extension with id "${extensionId}".`);
    const roof = sectionRoof(x.extension.roof, ask);
    if (typeof roof === "string") return fail("invalid", roof);
    const width = widthM ?? x.width;
    const base = { width, ...(depthM ? { depth: depthM } : {}), ...(heightM && !(storeys && storeys > all.length) ? { height: heightM } : {}), ...(storeys && storeys < all.length ? { storeys } : {}), roof };
    const faced: PlanCommand[] = finish ? all.slice(0, storeys).map((s) => ({ type: "setWallFinish", wallIds: [s.sideAId, s.frontWallId, s.sideBId], finish: finish === "house" ? null : finish })) : [];
    const attempts: PlanCommand[] = [];
    if (side && side !== x.facing) {
      const own = extensionWallIds(ground);
      const axes = deriveLevelGeometry(ground).axes;
      for (const wallId of wallsFacing(ground, side)) {
        if (own.has(wallId)) continue;
        const axis = axes.get(wallId)!;
        const gap = extensionSetback(axis.wall.thickness) - axis.wall.thickness / 2;
        attempts.push({ type: "updateExtension", extensionId, changes: { ...base, wallId, offset: offsetFor(where ?? "centre", gap, axis.length - gap, width) } });
      }
      if (!attempts.length) return fail("not-found", `No outside wall faces ${side}.`);
    } else {
      const { min, max } = extensionReach(ground, x);
      attempts.push({ type: "updateExtension", extensionId, changes: { ...base, ...(where ? { offset: offsetFor(where, min, max, width) } : {}) } });
    }
    let result: Ran | null = null;
    for (const command of attempts) {
      result = runAll(document, [command, ...faced], idPrefix);
      if (result.ok) break;
    }
    if (!result!.ok) return result!;
    const raised = storeys && storeys > all.length ? raiseExtension(result!.document, extensionId, storeys, `${idPrefix}up`, heightM ? { height: heightM } : {}) : null;
    if (raised && !raised.ok) return fail("no-space", raised.issues[0].message);
    const made = raised?.document ?? result!.document;
    if (made === document) return fail("no-change", "The extension is already like that.");
    return { ok: true, kind: "change", document: made, summary: `Changed the extension: ${sizeWords(made, extensionId)} on the ${extensionById(made.levels[0], extensionId)!.facing} side, ${SECTION_ROOF_LABEL[roof.form].toLowerCase()} roof.${raised ? ` ${raised.text}` : ""}${hiddenNote(document, made)}`, roomIds: extensionStoreys(made, extensionId).map((s) => s.extension.roomId) };
  },
});

const removeExtensionTool = tool({
  name: "remove_extension",
  description: "Take an extension off the house by its id, with every storey and the rooms in them. The house wall behind comes back as it was.",
  input: z.object({ extensionId: z.string().min(1) }),
  run({ document, idPrefix }, { extensionId }) {
    if (!document.levels[0].extensions?.[extensionId]) return fail("not-found", `There is no extension with id "${extensionId}".`);
    const result = runAll(document, [{ type: "deleteExtension", extensionId }], idPrefix);
    if (!result.ok) return result;
    return { ok: true, kind: "change", document: result.document, summary: "Removed the extension.", roomIds: [] };
  },
});

const setWingRoofTool = tool({
  name: "set_wing_roof",
  description: "Give one wing of an L, T or U-shaped house a roof of its own, different from the main roof, or put it back under the main roof. Wings and their ids are listed in each floor's outside in the summary; a rectangular house has none.",
  input: z.object({ wingId: z.string().min(1), roof: z.enum([...SECTION_ROOF_FORMS, "house"]), pitch: sectionRoofInput.pitch, covering: sectionRoofInput.covering }),
  run({ document, idPrefix }, { wingId, roof, pitch, covering }) {
    const level = document.levels.find((l) => wingsOf(l).some((w) => w.wallId === wingId));
    if (!level) return fail("not-found", `There is no wing with id "${wingId}".`);
    const next = roof === "house" ? null : sectionRoof(level.wingRoofs?.[wingId] ?? { form: roof }, { roof, pitch, covering });
    if (typeof next === "string") return fail("invalid", next);
    const result = runAll(document, [{ type: "setWingRoof", wallId: wingId, roof: next }], idPrefix);
    if (!result.ok) return result;
    return { ok: true, kind: "change", document: result.document, summary: next ? `Gave the wing its own ${SECTION_ROOF_LABEL[next.form].toLowerCase()} roof.` : "Put the wing back under the main roof.", roomIds: [] };
  },
});

export const exteriorTools: AgentTool[] = [setWallFinish, setWindowStyle, addPorch, addChimney, addDormers, addToRoof, withKnockOns(addExtensionTool), withKnockOns(updateExtensionTool), withKnockOns(removeExtensionTool, { allowLoss: true }), setWingRoofTool, withKnockOns(fillMarkedArea), withKnockOns(removeElement)];

/** What the model sees of a floor's outside: finishes that differ from the house's, window styles, and elements with their ids. */
export function exteriorSummary(level: Level, document?: PlanDocument) {
  const env = analyzeEnvelope(level);
  const sideOf = (wallId: Id) => (env.ok ? env.info.sideOfWall[wallId] : undefined);
  const finishes = Object.values(level.walls)
    .filter((w) => w.role === "external" && w.finish)
    .map((w) => ({ side: sideOf(w.id), finish: w.finish, ...(w.finishColour ? { colour: w.finishColour } : {}) }));
  const windows: Record<string, number> = {};
  for (const o of Object.values(level.openings)) {
    if (o.kind !== "window") continue;
    const words = `${o.shape ? `${o.shape} ` : ""}${o.style ?? "casement"}${o.shutters ? " with shutters" : ""}`;
    windows[words] = (windows[words] ?? 0) + 1;
  }
  const elements = Object.values(level.elements ?? {}).map((e) => ({ id: e.id, kind: e.kind, side: sideOf(e.wallId), widthM: round1(e.width), ...("depth" in e ? { depthM: round1(e.depth) } : {}), ...("roof" in e ? { roof: e.roof } : {}), ...(e.kind === "porch" ? { style: e.style ?? "posts" } : {}), ...(e.kind === "balcony" ? { balustrade: e.balustrade ?? "metal" } : {}) }));
  const roofWords = (r: SectionRoof) => ({ roof: r.form, ...(r.pitch !== undefined ? { pitch: r.pitch } : {}), ...(r.finish ? { covering: r.finish } : {}) });
  // An upper storey goes with its extension, which is listed on the ground floor.
  const extensions = extensionParts(level).filter((x) => !x.extension.base).map((x) => ({ id: x.extension.id, ...(document && storeysOf(document, x.extension.id) > 1 ? { storeys: storeysOf(document, x.extension.id) } : {}), side: x.facing, roomId: x.extension.roomId, widthM: round1(x.width), depthM: round1(x.depth), heightM: round1(x.height), ...roofWords(x.extension.roof) }));
  const wings = wingsOf(level).map((w) => ({ id: w.wallId, reaches: w.facing, ...(level.wingRoofs?.[w.wallId] ? roofWords(level.wingRoofs[w.wallId]) : { roof: "house" }) }));
  return {
    ...(finishes.length ? { wallFinishes: finishes } : {}),
    windowStyles: windows,
    ...(elements.length ? { elements } : {}),
    ...(extensions.length ? { extensions } : {}),
    ...(wings.length ? { wings } : {}),
  };
}
