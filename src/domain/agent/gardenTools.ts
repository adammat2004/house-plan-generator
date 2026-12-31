import { z } from "zod";
import type { GroundChanges, PlanCommand } from "../commands";
import { BALUSTRADES, DRIVEWAY_SURFACES, ELEMENT_LABEL, elementGroup, ELEMENT_LIMITS, ELEMENT_ROOFS, EXTERIOR_FINISHES, GARAGE_DOUBLE, GARAGE_ROOFS, GROUND_KINDS, GROUND_LABEL, GROUND_LIMITS, GROUND_SURFACE_LABEL, GROUND_SURFACES, PATIO_SURFACES } from "../exterior/catalog";
import { balconyChange, balconyCommands, nameBehind, placeBalcony, roomFronts } from "../exterior/balcony";
import { closeWindowNote } from "../exterior/closeWindows";
import { compassSide, rearSideOf, streetSide } from "../exterior/facing";
import { extensionWallIds } from "../exterior/extensions";
import { balconiesOf, groundsOf, groundSurface, placeGround, resizeGround, sideOfGround } from "../exterior/grounds";
import { deriveLevelGeometry } from "../geometry/derive";
import { analyzeEnvelope } from "../geometry/envelope";
import { roundToPrecision } from "../geometry/numeric";
import { storeyName } from "../plan/levels";
import type { Ground, Id, Level, PlanDocument } from "../plan/types";
import { withKnockOns } from "./knockOns";
import { fitOn, floorSchema, m, place, round1, runAll, sideSchema, wallsFacing } from "./exteriorTools";
import type { AgentTool, ToolOutcome } from "./types";

/**
 * The assistant's tools for balconies and for what's in the garden: patios,
 * driveways and garages standing apart from the house. Sides are the plan's,
 * as in the other outside tools; the tools find the place.
 */

function tool<S extends z.ZodType>(definition: AgentTool<S>): AgentTool {
  return definition as unknown as AgentTool;
}
const fail = (code: string, message: string): ToolOutcome => ({ ok: false, code, message });
const changed = (document: PlanDocument, summary: string): ToolOutcome => ({ ok: true, kind: "change", document, summary, roomIds: [] });

/** Where a balcony goes on a wall: a stretch `from`–`to` it has to stay within. */
interface Stretch {
  wallId: Id;
  from: number;
  to: number;
}

const addBalcony = tool({
  name: "add_balcony",
  description:
    "Add a balcony to an upper floor, with glass doors onto it if there's no door there already (a window becomes the doors where there is one). Give roomId for a balcony off a certain room, or a side; with neither it goes on the back, off a bedroom where there is one, and never off a bathroom. The floor defaults to the first floor. It can't go over an extension's or a lower part's roof.",
  input: z.object({
    roomId: z.string().min(1).optional().describe("An upstairs room it opens off."),
    side: sideSchema.optional().describe("Defaults to the back of the house, over the garden."),
    floor: floorSchema.optional(),
    widthM: z.number().min(ELEMENT_LIMITS.balcony.width.min).max(ELEMENT_LIMITS.balcony.width.max).optional(),
    depthM: z.number().min(ELEMENT_LIMITS.balcony.depth.min).max(ELEMENT_LIMITS.balcony.depth.max).optional(),
    place: place.optional(),
    balustrade: z.enum(BALUSTRADES).optional(),
  }),
  run({ document, idPrefix }, { roomId, side, floor, widthM, depthM, place: at, balustrade }) {
    if (document.levels.length < 2) return fail("not-found", "A balcony needs an upper floor, and this house has only a ground floor. add_floor can add one.");
    const rear = rearSideOf(document.levels[0]);
    const roomLevel = roomId ? document.levels.findIndex((l) => l.rooms[roomId]) : -1;
    if (roomId && roomLevel < 0) return fail("not-found", `There is no room with id "${roomId}".`);
    const index = roomId ? roomLevel : (floor ?? 1);
    if (index === 0) return fail("invalid", "Balconies go on upper floors. On the ground floor add a patio instead.");
    const level = document.levels[index];
    if (!level) return fail("not-found", "The house doesn't have that floor.");
    const axes = deriveLevelGeometry(level).axes;
    const facing = side ?? (roomId ? undefined : rear);
    const sides = facing ? new Set(wallsFacing(level, facing)) : null;
    if (!at) {
      const own = Object.values(level.walls).filter((w) => w.role === "external" && (!sides || sides.has(w.id))).map((w) => w.id);
      const walls = roomId || side ? [own] : (["back", "left", "right", "front"] as const).map((s) => wallsFacing(level, compassSide(s, rear)));
      const spot = placeBalcony(document, level, { walls, ...(roomId ? { roomId } : {}), ...(widthM ? { width: widthM } : {}), ...(depthM ? { depth: depthM } : {}), ...(balustrade ? { balustrade } : {}) }, idPrefix);
      const result = typeof spot === "string" ? null : runAll(document, spot.commands, idPrefix);
      if (typeof spot !== "string" && result?.ok) {
        const env = analyzeEnvelope(level);
        const on = env.ok ? env.info.sideOfWall[spot.balcony.wallId] : undefined;
        const room = nameBehind(level, spot.roomId);
        return changed(result.document, `Added a ${m(spot.balcony.width)} m balcony${room ? ` off the ${room},` : ""}${on ? ` on the ${on} side of the ${storeyName(index).toLowerCase()}` : ""}${spot.note}.`);
      }
      // Off a bathroom only when that room or side was asked for, which the plain way of finding a place allows.
      if (!roomId && !side) return fail("no-space", typeof spot === "string" ? spot : result && !result.ok ? result.message : "No room there suits a balcony.");
    }
    const stretches: Stretch[] = roomId ? roomFronts(document, roomId).filter((s) => !sides || sides.has(s.wallId)) : wallsFacing(level, facing).map((wallId) => ({ wallId, from: 0, to: axes.get(wallId)!.length }));
    if (!stretches.length) return fail("not-found", roomId ? `That room has no outside wall${side ? ` facing ${side}` : ""}.` : `No outside wall faces ${facing}.`);
    let why = "";
    for (const { wallId, from, to } of stretches) {
      const width = roundToPrecision(widthM ?? Math.min(ELEMENT_LIMITS.balcony.width.default, to - from));
      if (width < ELEMENT_LIMITS.balcony.width.min || to - from < width - 1e-6) continue;
      const taken = Object.values(level.elements ?? {}).filter((e) => e.wallId === wallId && elementGroup(e.kind) === "air").map((e) => [e.offset, e.offset + e.width] as const);
      // Over a door that's there already when the choice is free, else the middle.
      const door = Object.values(level.openings).find((o) => o.wallId === wallId && o.kind === "door" && o.offset >= from && o.offset + o.width <= to);
      const centre = at === "left" ? from + width / 2 : at === "right" ? to - width / 2 : !at && door ? door.offset + door.width / 2 : (from + to) / 2;
      const offset = fitOn(axes.get(wallId)!.length, width, Math.min(Math.max(centre, from + width / 2), to - width / 2), taken);
      if (offset === null) continue;
      const made = balconyCommands(document, { kind: "balcony", wallId, offset, width, depth: depthM ?? ELEMENT_LIMITS.balcony.depth.default, ...(balustrade ? { balustrade } : {}) }, idPrefix);
      if (typeof made === "string") {
        why ||= made;
        continue;
      }
      const result = runAll(document, made.commands, idPrefix);
      if (!result.ok) {
        why ||= result.message;
        continue;
      }
      return changed(result.document, `Added a ${m(width)} m balcony on the ${roomId ? `${level.rooms[roomId].name.toLowerCase()}` : `${facing} side of the ${storeyName(index).toLowerCase()}`}${made.note}.`);
    }
    return fail("no-space", why || "There's no free stretch of wall there wide enough for a balcony.");
  },
});

const updateElement = tool({
  name: "update_exterior_element",
  description: "Resize, move or restyle a porch, chimney, dormer or balcony by its id. Only give what should change. A width or depth is in metres; roof is for porches and dormers, balustrade for balconies, finish for chimneys.",
  input: z.object({
    elementId: z.string().min(1),
    widthM: z.number().positive().max(20).optional(),
    depthM: z.number().positive().max(10).optional(),
    side: sideSchema.optional(),
    place: place.optional(),
    roof: z.enum(ELEMENT_ROOFS).optional(),
    balustrade: z.enum(BALUSTRADES).optional(),
    finish: z.enum(EXTERIOR_FINISHES).optional(),
  }),
  run({ document, idPrefix }, { elementId, widthM, depthM, side, place: at, roof, balustrade, finish }) {
    const level = document.levels.find((l) => l.elements?.[elementId]);
    const element = level?.elements?.[elementId];
    if (!level || !element) return fail("not-found", `There is no porch, chimney, dormer or balcony with id "${elementId}".`);
    const label = ELEMENT_LABEL[element.kind].toLowerCase();
    if (roof && element.kind !== "porch" && element.kind !== "dormer") return fail("invalid", `A ${label} has no roof to change.`);
    if (balustrade && element.kind !== "balcony") return fail("invalid", "Only balconies have a balustrade.");
    if (finish && element.kind !== "chimney") return fail("invalid", `A ${label} takes the house's finish.`);
    if (depthM !== undefined && element.kind === "dormer") return fail("invalid", "A dormer's depth follows the roof.");
    const axes = deriveLevelGeometry(level).axes;
    const width = widthM ?? element.width;
    const own = extensionWallIds(level);
    const walls = side && !wallsFacing(level, side).includes(element.wallId) ? [...wallsFacing(level, side)].sort((a, b) => Number(own.has(a)) - Number(own.has(b))) : [element.wallId];
    let why = "";
    for (const wallId of walls) {
      const length = axes.get(wallId)?.length ?? 0;
      const taken = Object.values(level.elements ?? {}).filter((e) => e.id !== elementId && e.wallId === wallId && elementGroup(e.kind) === elementGroup(element.kind)).map((e) => [e.offset, e.offset + e.width] as const);
      const centre = at === "left" ? width / 2 : at === "right" ? length - width / 2 : at === "centre" || wallId !== element.wallId ? length / 2 : element.offset + element.width / 2;
      const offset = length < width ? null : fitOn(length, width, centre, taken);
      if (offset === null) continue;
      const changes = { wallId, offset, width, ...(depthM !== undefined ? { depth: depthM } : {}), ...(roof ? { roof } : {}), ...(balustrade ? { balustrade } : {}), ...(finish ? { finish } : {}) };
      // A balcony's own doors go with it.
      const commands = balconyChange(document, elementId, changes, idPrefix);
      if (typeof commands === "string") {
        why ||= commands;
        continue;
      }
      const result = runAll(document, commands, idPrefix);
      if (!result.ok) {
        why ||= result.message;
        continue;
      }
      const now = result.document.levels.find((l) => l.elements?.[elementId])!.elements![elementId];
      if (JSON.stringify(now) === JSON.stringify(element)) return fail("no-change", `The ${label} is already like that.`);
      return changed(result.document, `Changed the ${label}: ${m(now.width)} m wide${"depth" in now ? `, ${m(now.depth)} m deep` : ""}${side ? `, on the ${side} side` : ""}.`);
    }
    return fail("no-space", why || `There's no wall${side ? ` on the ${side} side` : ""} with room for a ${m(width)} m ${label}.`);
  },
});

const groundInput = {
  side: sideSchema.optional(),
  place: place.optional(),
  widthM: z.number().positive().max(20).optional().describe("Across its front (along the house for a patio)."),
  depthM: z.number().positive().max(40).optional().describe("From front to back."),
  surface: z.enum(GROUND_SURFACES).optional().describe("For a patio or driveway. Tarmac is for driveways and decking for patios."),
  roof: z.enum(GARAGE_ROOFS).optional().describe("For a garage."),
  cars: z.number().int().min(1).max(2).optional().describe("For a garage."),
};

const surfaceProblem = (kind: Ground["kind"], surface: (typeof GROUND_SURFACES)[number] | undefined, roof: unknown): string | null => {
  if (kind === "garage") return surface ? "A garage has no paving of its own." : null;
  if (roof) return `A ${kind} has no roof.`;
  const can: readonly string[] = kind === "patio" ? PATIO_SURFACES : DRIVEWAY_SURFACES;
  return surface && !can.includes(surface) ? `A ${kind} can be laid in ${can.join(", ")}.` : null;
};
const describe = (g: Ground) => `${m(g.width)} × ${m(g.depth)} m`;
const laidIn = (g: Ground) => (g.kind === "garage" ? `, ${g.roof} roof` : ` in ${GROUND_SURFACE_LABEL[groundSurface(g)!].toLowerCase()}`);

const addToGarden = tool({
  name: "add_to_garden",
  description:
    "Add a patio, a driveway or a garage standing apart from the house. Leave out what the user didn't ask for: a patio goes by the garden doors at the back, a driveway runs from the street to the garage or beside the house, and a garage stands beside the house facing the street. A patio or driveway takes the place of the automatic terrace or drive.",
  input: z.object({ kind: z.enum(GROUND_KINDS), ...groundInput, finish: z.enum(EXTERIOR_FINISHES).optional().describe("A garage's walls, when not the house's own.") }),
  run({ document, idPrefix, site }, { kind, side, place: at, widthM, depthM, surface, roof, cars, finish }) {
    const problem = surfaceProblem(kind, surface, roof);
    if (problem) return fail("invalid", problem);
    const ground = document.levels[0];
    const width = widthM ?? (kind === "garage" && cars === 2 ? GARAGE_DOUBLE : undefined);
    const where = side ? streetSide(side, rearSideOf(ground)) : undefined;
    const spot = placeGround(ground, kind, { avoid: balconiesOf(document), ...(where ? { side: where } : {}), ...(at ? { at } : {}), ...(width ? { width } : {}), ...(depthM ? { depth: depthM } : {}), ...(site ? { site } : {}) });
    if (typeof spot === "string") return fail("no-space", spot);
    const id = `${idPrefix}${kind}`;
    const made = { ...spot, id, ...(kind === "garage" ? { ...(roof ? { roof } : {}), ...(finish ? { finish } : {}) } : surface ? { surface } : {}) } as typeof spot;
    const result = runAll(document, [{ type: "addGround", ground: made }], idPrefix);
    if (!result.ok) return result;
    const g = result.document.levels[0].grounds![id];
    return changed(result.document, `Added a ${describe(g)} ${kind === "garage" ? "detached garage" : kind}${laidIn(g)}.${g.kind === "garage" ? closeWindowNote(ground, g) : ""}`);
  },
});

const updateGardenItem = tool({
  name: "update_garden_item",
  description: "Resize, move or restyle a patio, driveway or detached garage by its id (listed under garden in the summary). Only give what should change.",
  input: z.object({ itemId: z.string().min(1), ...groundInput, finish: z.enum([...EXTERIOR_FINISHES, "house"]).optional().describe("A garage's walls.") }),
  run({ document, idPrefix, site }, { itemId, side, place: at, widthM, depthM, surface, roof, cars, finish }) {
    const ground = document.levels[0];
    const g = ground.grounds?.[itemId];
    if (!g) return fail("not-found", `There is nothing in the garden with id "${itemId}".`);
    const problem = surfaceProblem(g.kind, surface, roof);
    if (problem) return fail("invalid", problem);
    const width = widthM ?? (g.kind === "garage" && cars ? (cars === 2 ? GARAGE_DOUBLE : GROUND_LIMITS.garage.width.default) : g.width);
    const depth = depthM ?? g.depth;
    const look: GroundChanges = { ...(surface ? { surface } : {}), ...(roof ? { roof } : {}), ...(finish ? { finish: finish === "house" ? null : finish } : {}) };
    let attempts: GroundChanges[];
    if (side || at) {
      const rear = rearSideOf(ground);
      const spot = placeGround(ground, g.kind, { avoid: balconiesOf(document), side: side ? streetSide(side, rear) : streetSide(sideOfGround(ground, g), rear), ...(at ? { at } : {}), width, depth, moving: itemId, ...(site ? { site } : {}) });
      if (typeof spot === "string") return fail("no-space", spot);
      attempts = [{ position: spot.position, facing: spot.facing, width: spot.width, depth: spot.depth }];
    } else attempts = resizeGround(g, width, depth);
    let why = "";
    for (const changes of attempts) {
      const result = runAll(document, [{ type: "updateGround", groundId: itemId, changes: { ...changes, ...look } }], idPrefix);
      if (!result.ok) {
        why ||= result.message;
        continue;
      }
      const now = result.document.levels[0].grounds![itemId];
      if (JSON.stringify(now) === JSON.stringify(g)) return fail("no-change", `The ${g.kind} is already like that.`);
      return changed(result.document, `Changed the ${g.kind}: ${describe(now)}${laidIn(now)}.${g.kind === "garage" && (side || at || width > g.width || depth > g.depth) ? closeWindowNote(ground, now) : ""}`);
    }
    return fail("no-space", why);
  },
});

const removeGardenItem = tool({
  name: "remove_garden_item",
  description: "Remove a patio, driveway or detached garage by its id, or give kind to take away the automatic terrace (patio) or drive (driveway) the garden comes with.",
  input: z.object({ itemId: z.string().min(1).optional(), kind: z.enum(["patio", "driveway"]).optional() }),
  run({ document, idPrefix }, { itemId, kind }) {
    const ground = document.levels[0];
    let command: PlanCommand;
    let what: string;
    if (itemId) {
      const g = ground.grounds?.[itemId];
      if (!g) return fail("not-found", `There is nothing in the garden with id "${itemId}".`);
      command = { type: "deleteGround", groundId: itemId };
      what = g.kind;
    } else {
      if (!kind) return fail("invalid", "Give the id of what to remove, or its kind.");
      const same = groundsOf(ground).filter((g) => g.kind === kind);
      if (same.length > 1) return fail("ambiguous", `There are ${same.length}. Give the id of the one to remove.`);
      if (!same.length && ground.bareGarden?.includes(kind)) return fail("not-found", `There is no ${GROUND_LABEL[kind].toLowerCase()}.`);
      command = same.length ? { type: "deleteGround", groundId: same[0].id } : { type: "setBareGarden", part: kind, bare: true };
      what = same.length ? kind : kind === "patio" ? "terrace" : "drive";
    }
    const result = runAll(document, [command], idPrefix);
    if (!result.ok) return result;
    return changed(result.document, `Removed the ${what}.`);
  },
});

export const gardenTools: AgentTool[] = [withKnockOns(addBalcony), withKnockOns(updateElement), addToGarden, updateGardenItem, removeGardenItem];

/** What the model sees of the garden: patios, driveways and detached garages with their ids. */
export function gardenSummary(level: Level) {
  const items = groundsOf(level).map((g) => ({
    id: g.id,
    kind: g.kind === "garage" ? "detached garage" : g.kind,
    side: sideOfGround(level, g),
    widthM: round1(g.width),
    depthM: round1(g.depth),
    ...(g.kind === "garage" ? { roof: g.roof, walls: g.finish ?? "house" } : { surface: groundSurface(g) }),
  }));
  const own = (kind: "patio" | "driveway") => !groundsOf(level).some((g) => g.kind === kind) && !level.bareGarden?.includes(kind);
  const garages = Object.values(level.openings).some((o) => o.kind === "door" && o.garage) || groundsOf(level).some((g) => g.kind === "garage");
  return { ...(items.length ? { items } : {}), automaticTerrace: own("patio"), automaticDrive: garages && own("driveway") };
}
