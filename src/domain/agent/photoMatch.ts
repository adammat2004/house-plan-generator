import { z } from "zod";
import type { PlanCommand } from "../commands";
import { ELEMENT_LIMITS, ELEMENT_ROOFS, PORCH_STYLE_SIZE, EXTERIOR_FINISHES, GABLE_FACINGS, takesWallColour, WALL_COLOURS, WINDOW_STYLES } from "../exterior/catalog";
import { compassSide, rearSideOf, ridgeAlongX, ridgeAxis, type StreetSide } from "../exterior/facing";
import { analyzeEnvelope } from "../geometry/envelope";
import { deriveLevelGeometry } from "../geometry/derive";
import { DOOR_PRESET } from "../plan/defaults";
import type { PlanDocument, Window } from "../plan/types";
import { extensionWallIds } from "../exterior/extensions";
import { setExteriorAppearance, type ExteriorChange } from "../project/exterior";
import { DOOR_COLOURS, EXTERIOR_STYLES, FRAME_FINISHES, ROOF_FINISHES, ROOF_FORMS, type Appearance } from "../project/schema";
import { addDormersOn, addOn, gableEnd, runAll, wallsFacing } from "./exteriorTools";
import { bayFits } from "./bays";
import { frontWindowCommands } from "./frontWindows";
import { addGarageOn, hasGarageDoor } from "./garage";

/**
 * A photo of a house, read into everything the exterior model can hold:
 * the roof (shape, covering, pitch, which way the gables face), the walls
 * (the main facing, the upper floor's, and any side or floor faced
 * otherwise), the frames, the front door, the windows, and the porch,
 * chimneys and dormers. Claude fills this in, either from Home before the
 * house exists or with the assistant's match_photo tool; `matchPhoto` then
 * applies it with the domain's own commands, so a reading can never make a
 * house the editor couldn't.
 *
 * Every field is required and nullable, so the schema compiles to a strict
 * structured output; numbers carry no limits there and are clamped here.
 * The API takes at most 16 nullable fields in one schema.
 */

/** Dormers in photos are mostly one window wide, m. */
const PHOTO_DORMER = 1.3;

const STREET_SIDES = ["front", "back", "left", "right"] as const;

const facingSchema = z.object({
  finish: z.enum(EXTERIOR_FINISHES),
  /** Only for render, painted brick and weatherboard; null for the finish's own colour. */
  colour: z.enum(WALL_COLOURS).nullable(),
});

export const photoReadingSchema = z.object({
  /** False when the picture isn't the outside of a house; nothing else is used then. */
  isHouse: z.boolean(),
  /** The photo is of the inside of a room (a kitchen, a living room) instead. */
  isRoom: z.boolean(),
  /** One or two plain sentences describing the house, shown to the user. */
  summary: z.string(),
  /** Floors above ground, counting rooms in the roof (dormers) as a floor only when they have their own full-height walls. */
  storeys: z.number().int().nullable(),
  /** The house's outline seen from above, as far as the photo shows it: a plain box, or with wings. */
  shape: z.enum(["rectangle", "L", "T", "U"]).nullable(),
  /** How wide the front is for the house's depth or height; picks the layout, on Home only. */
  frontage: z.enum(["narrow", "medium", "wide"]).nullable(),
  /** Where the front door is along the front, as seen from the street; Home only too. */
  frontDoorAt: z.enum(["left", "centre", "right"]).nullable(),
  style: z.enum(EXTERIOR_STYLES).nullable(),
  roof: z
    .object({
      form: z.enum(ROOF_FORMS),
      finish: z.enum(ROOF_FINISHES),
      /** Degrees from level; null when it can't be judged. */
      pitch: z.number().int().nullable(),
      /** For a gabled roof: whether the main gable faces the street or the ridge runs along it. */
      gables: z.enum(GABLE_FACINGS).nullable(),
    })
    .nullable(),
  /** The facing over most of the house. */
  walls: facingSchema,
  /** The upper floor's facing when it differs from the ground floor's (e.g. brick below, render above). */
  upperWalls: facingSchema.nullable(),
  /** Any one side or floor of a side faced differently again, e.g. a timber-clad gable. */
  accents: z.array(facingSchema.extend({ side: z.enum(STREET_SIDES), floor: z.enum(["ground", "upper"]).nullable() })),
  frames: z.enum(FRAME_FINISHES).nullable(),
  frontDoor: z.enum(DOOR_COLOURS).nullable(),
  windows: z.object({ style: z.enum(WINDOW_STYLES), shutters: z.boolean() }).nullable(),
  /** How many windows the front has on the ground floor and on each floor above, not counting dormers; 0 when there are none or it can't be told, which leaves the house's own. */
  frontWindows: z.object({ ground: z.number().int(), upper: z.number().int() }),
  /** Bay windows on the front: where, and whether each runs up over both floors. */
  bays: z.array(z.object({ at: z.enum(["left", "centre", "right"]), floors: z.enum(["ground", "both"]) })),
  /** A garage attached to the house, by how many cars its doors take; 0 when none shows. */
  garage: z.object({ cars: z.number().int(), side: z.enum(["left", "right"]) }),
  /** "door" is a canopy or small porch over the front door; "wide" runs along much of the front, like a veranda; "portico" is grand columns up to the roof under a pediment. */
  porch: z.object({ size: z.enum(["door", "wide", "portico"]), roof: z.enum(ELEMENT_ROOFS) }).nullable(),
  chimneys: z.array(z.object({ side: z.enum(STREET_SIDES) })),
  dormers: z.object({ side: z.enum(STREET_SIDES), count: z.number().int(), roof: z.enum(ELEMENT_ROOFS) }).nullable(),
  /** Things in the photo the app can't make yet (a turret, a balcony, a bow of columns), as short phrases. */
  notMatched: z.array(z.string()),
});

export type PhotoReading = z.infer<typeof photoReadingSchema>;

export interface PhotoMatch {
  document: PlanDocument;
  appearance: Appearance;
  /** What was matched, as short phrases for the chat. */
  matched: string[];
  /** What the photo shows that wasn't matched, and why. */
  skipped: string[];
}

const words = (s: string) => s.replace(/_/g, " ");
const facingWords = (f: z.infer<typeof facingSchema>) => `${f.colour && takesWallColour(f.finish) ? `${words(f.colour)} ` : ""}${words(f.finish === "white_render" ? "render" : f.finish)}`;
const clampInt = (v: number, min: number, max: number) => Math.round(Math.min(max, Math.max(min, v)));

/** Whether a gabled roof over the house can face its gables that way: a long house keeps its ridge along its length. */
function gablesTurn(document: PlanDocument, gables: (typeof GABLE_FACINGS)[number]): boolean {
  const top = analyzeEnvelope(document.levels[document.levels.length - 1]);
  // A house with wings has a ridge over each, so no one answer covers it.
  if (!top.ok || !top.info.isRectangle) return true;
  const ridge = ridgeAxis(gables, rearSideOf(document.levels[0]));
  return ridgeAlongX(top.info.width, top.info.depth, ridge) === (ridge === "x");
}

/** The house's look as the photo has it. Fields the photo doesn't settle are left as they are. */
export function lookFromReading(appearance: Appearance | undefined, reading: PhotoReading): Appearance {
  const change: ExteriorChange = {
    exterior: reading.walls.finish,
    wallColour: reading.walls.colour && takesWallColour(reading.walls.finish) ? reading.walls.colour : undefined,
    ...(reading.frames ? { frames: reading.frames } : {}),
    ...(reading.frontDoor ? { doorColour: reading.frontDoor } : {}),
    ...(reading.style ? { exteriorStyle: reading.style } : {}),
  };
  if (reading.roof) {
    change.roofForm = reading.roof.form;
    change.roof = reading.roof.finish;
    if (reading.roof.pitch !== null) change.roofPitch = clampInt(reading.roof.pitch, 15, 55);
    change.gableFacing = reading.roof.form === "gabled" ? (reading.roof.gables ?? undefined) : undefined;
  }
  const next = setExteriorAppearance(appearance, change);
  // A photo with no colour named means the finish's own colour, not the last one chosen.
  if (!change.wallColour) delete next.wallColour;
  return next;
}

/**
 * Applies a reading to a house: the look, then the plan's walls, windows and
 * elements. It replaces what was there (own wall finishes, porches,
 * chimneys and dormers), so matching the same photo twice changes nothing
 * the second time. Each part that can't be made is skipped with a reason
 * rather than failing the rest.
 */
export function matchPhoto(document: PlanDocument, appearance: Appearance | undefined, reading: PhotoReading, idPrefix: string): PhotoMatch {
  const matched: string[] = [];
  const skipped: string[] = [];
  const look = lookFromReading(appearance, reading);
  if (reading.roof) {
    const r = reading.roof;
    const turned = r.form === "gabled" && r.gables !== null && gablesTurn(document, r.gables);
    const gables = turned ? (r.gables === "front" ? ", gable to the street" : ", gables to the sides") : "";
    if (r.form === "gabled" && r.gables && !turned) skipped.push(r.gables === "front" ? "the gable facing the street (this house is too wide for it)" : "the gables at the sides (this house is too deep for them)");
    matched.push(r.form === "flat" ? `a flat ${words(look.roof)} roof` : `a ${look.roofPitch ?? ""}${look.roofPitch ? "° " : ""}${r.form} ${words(look.roof)} roof${gables}`);
  }
  matched.push(`${facingWords(reading.walls)} walls`);
  if (reading.frames) matched.push(`${reading.frames} frames`);
  if (reading.frontDoor) matched.push(`a ${reading.frontDoor} front door`);

  const rear = rearSideOf(document.levels[0]);
  const side = (s: StreetSide) => compassSide(s, rear);
  let doc = document;
  let step = 0;
  const run = (commands: PlanCommand[], what: string): boolean => {
    if (!commands.length) return false;
    const result = runAll(doc, commands, `${idPrefix}p${step++}-`);
    if (!result.ok) {
      skipped.push(`${what}: ${result.message}`);
      return false;
    }
    doc = result.document;
    return true;
  };

  // Start the walls and elements clean, so the photo's are the only ones.
  const ownFinishes = doc.levels.map((level) => Object.values(level.walls).filter((w) => w.role === "external" && w.finish).map((w) => w.id)).filter((ids) => ids.length);
  run(ownFinishes.map((wallIds) => ({ type: "setWallFinish", wallIds, finish: null, colour: null })), "Clearing the walls' own finishes");
  const oldElements = doc.levels.flatMap((level) => Object.keys(level.elements ?? {}));
  run(oldElements.map((elementId) => ({ type: "deleteElement", elementId })), "Clearing the porches, chimneys and dormers");

  const finishCommand = (wallIds: string[], f: z.infer<typeof facingSchema>): PlanCommand => ({ type: "setWallFinish", wallIds, finish: f.finish, colour: f.colour && takesWallColour(f.finish) ? f.colour : null });
  if (reading.upperWalls) {
    if (doc.levels.length < 2) skipped.push(`the upper floor's ${facingWords(reading.upperWalls)} (this house has one floor)`);
    else if (run(doc.levels.slice(1).map((level) => finishCommand(wallsFacing(level, undefined), reading.upperWalls!)), "The upper floor's walls")) matched.push(`${facingWords(reading.upperWalls)} upstairs`);
  }
  for (const accent of reading.accents.slice(0, 6)) {
    const levels = accent.floor === "ground" ? doc.levels.slice(0, 1) : accent.floor === "upper" ? doc.levels.slice(1) : doc.levels;
    const commands = levels.map((level) => wallsFacing(level, side(accent.side))).filter((ids) => ids.length).map((ids) => finishCommand(ids, accent));
    const where = `${accent.floor === "upper" ? "upstairs " : accent.floor === "ground" ? "downstairs " : ""}on the ${accent.side === "back" ? "back" : accent.side === "front" ? "front" : `${accent.side} side`}`;
    if (!commands.length) skipped.push(`${facingWords(accent)} ${where} (no wall there)`);
    else if (run(commands, `${facingWords(accent)} ${where}`)) matched.push(`${facingWords(accent)} ${where}`);
  }

  doc.levels.forEach((level, i) => {
    const count = i === 0 ? reading.frontWindows.ground : reading.frontWindows.upper;
    if (!count || count < 1) return;
    const lay = (beside: number) => frontWindowCommands(level, side("front"), count, reading.windows?.shutters ?? false, `${idPrefix}w${i}-`, beside);
    // Clear of a porch over the door, so its posts don't stand across a window: worth one window fewer.
    const porch = i === 0 && reading.porch?.size === "door" ? lay((ELEMENT_LIMITS.porch.width.default - DOOR_PRESET.width) / 2) : null;
    const { commands, made } = porch && porch.commands.length && porch.made >= Math.min(count, lay(0).made) - 1 ? porch : lay(0);
    const floor = i === 0 ? "downstairs" : i === 1 ? "upstairs" : "on the top floor";
    const where = doc.levels.length === 1 ? "across the front" : `across the front ${floor}`;
    if (!run(commands, `Windows ${where}`)) return;
    matched.push(`${made} window${made === 1 ? "" : "s"} ${where}`);
    if (made < Math.min(count, 9)) skipped.push(`all ${count} windows ${where} (${made} fit${made === 1 ? "s" : ""} this house)`);
  });

  if (reading.windows) {
    const { style, shutters } = reading.windows;
    const commands: PlanCommand[] = doc.levels.flatMap((level) => {
      const outside = new Set(level.envelope.wallIds);
      return Object.values(level.openings)
        .filter((o) => o.kind === "window" && outside.has(o.wallId))
        .map((o): PlanCommand => ({ type: "updateOpening", openingId: o.id, changes: { style: style === "casement" ? null : style, shutters: (shutters && !(o as Window).bay) || null } }));
    });
    if (run(commands, "The windows")) matched.push(`${words(style)} windows${shutters ? " with shutters" : ""}`);
  }

  reading.bays.slice(0, 3).forEach((bay) => {
    const where = `at the ${bay.at === "centre" ? "middle" : bay.at} of the front`;
    const front = side("front");
    const overDoor = reading.porch?.size === "door";
    // Nothing stands out under a veranda.
    const { low, high } = reading.porch?.size === "wide" ? { low: null, high: null } : bayFits(doc.levels, front, bay.at, bay.floors === "both", overDoor);
    if (!low) return void skipped.push(`a bay window ${where} (no window there has the room)`);
    if (!run([low.command], `A bay window ${where}`)) return;
    const both = !!high && run([high.command], `The top of the bay window ${where}`);
    matched.push(`a ${both ? "two-storey " : ""}bay window ${where}`);
    if (bay.floors === "both" && !both) skipped.push(`the upper half of the bay window ${where}`);
  });

  const apply = (outcome: ReturnType<typeof addOn>, what: string) => {
    if (!outcome.ok) skipped.push(`${what}: ${outcome.message}`);
    else if (outcome.kind === "change") {
      doc = outcome.document;
      matched.push(what);
    }
  };
  if (reading.porch) {
    const front = side("front");
    const ground = doc.levels[0];
    const axes = deriveLevelGeometry(ground).axes;
    const frontLength = Math.max(0, ...wallsFacing(ground, front).map((id) => axes.get(id)?.length ?? 0));
    const limits = ELEMENT_LIMITS.porch;
    const portico = reading.porch.size === "portico";
    const width = portico ? Math.min(PORCH_STYLE_SIZE.portico!.width, Math.round(frontLength * 0.6 * 10) / 10) : reading.porch.size === "wide" ? Math.min(limits.width.max, Math.max(limits.width.default, Math.round(frontLength * 0.7 * 10) / 10)) : limits.width.default;
    const depth = portico ? PORCH_STYLE_SIZE.portico!.depth : reading.porch.size === "wide" ? 2 : limits.depth.default;
    const roof = reading.porch.roof;
    apply(
      addOn(doc, `${idPrefix}porch-`, 0, "porch", front, (wallId, offset) => ({ kind: "porch", wallId, offset, width, depth, roof, ...(portico ? { style: "portico" as const } : {}) }), width, true),
      portico ? "a columned portico" : `a ${reading.porch.size === "wide" ? "veranda-style" : roof} porch`,
    );
  }
  if (reading.garage.cars > 0) {
    const what = `a ${reading.garage.cars > 1 ? "double" : "single"} garage on the ${reading.garage.side}`;
    if (hasGarageDoor(doc.levels[0])) matched.push("the garage it already has");
    else {
      const made = addGarageOn(doc, `${idPrefix}garage-`, reading.garage.side, reading.garage.cars > 1 ? 2 : 1, look.roofForm);
      if (made.ok) {
        doc = made.document;
        matched.push(what);
      } else skipped.push(`${what}: ${made.message}`);
    }
  }
  reading.chimneys.slice(0, 4).forEach((c, i) => {
    const width = ELEMENT_LIMITS.chimney.width.default;
    apply(
      addOn(doc, `${idPrefix}chimney${i}-`, 0, "chimney", side(c.side), (wallId, offset) => ({ kind: "chimney", wallId, offset, width, depth: ELEMENT_LIMITS.chimney.depth.default }), width, false),
      `a chimney on the ${c.side === "back" || c.side === "front" ? c.side : `${c.side} side`}`,
    );
  });
  if (reading.dormers) {
    const n = clampInt(reading.dormers.count, 1, 4);
    const where = reading.dormers.side === "back" || reading.dormers.side === "front" ? `the ${reading.dormers.side}` : `the ${reading.dormers.side} side`;
    const facing = side(reading.dormers.side);
    if (look.roofForm !== "hipped" && look.roofForm !== "gabled") skipped.push("dormers (they need a pitched roof)");
    else if (gableEnd(doc, look, facing)) skipped.push(`dormers on ${where} (that's a gable end, with no roof slope to hold them)`);
    else {
      // Narrower dormers, then fewer, rather than none on a short roof.
      const top = doc.levels[doc.levels.length - 1];
      const length = deriveLevelGeometry(top).axes.get(wallsFacing(top, facing).find((id) => !extensionWallIds(top).has(id)) ?? "")?.length ?? 0;
      const { min } = ELEMENT_LIMITS.dormer.width;
      const widthFor = (k: number) => Math.min(PHOTO_DORMER, Math.floor(((length - 0.65 * (k + 1)) / k) * 10) / 10);
      let fits = n;
      while (fits > 1 && widthFor(fits) < min) fits--;
      apply(addDormersOn(doc, `${idPrefix}dormers-`, facing, fits, Math.max(min, widthFor(fits)), reading.dormers.roof), `${fits} dormer${fits > 1 ? "s" : ""} on ${where}`);
      if (fits < n) skipped.push(`all ${n} dormers on ${where} (${fits} fit${fits === 1 ? "s" : ""} this roof)`);
    }
  }

  if (reading.storeys !== null && reading.storeys !== doc.levels.length) {
    skipped.push(`the photo's house has ${reading.storeys} floor${reading.storeys > 1 ? "s" : ""}; this one has ${doc.levels.length}`);
  }
  for (const note of reading.notMatched.slice(0, 6)) if (note.trim()) skipped.push(note.trim());
  return { document: doc, appearance: look, matched, skipped };
}
