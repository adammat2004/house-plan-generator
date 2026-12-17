import { z } from "zod";
import type { PlanCommand } from "../commands";
import { ELEMENT_LIMITS, ELEMENT_ROOFS, EXTERIOR_FINISHES, GABLE_FACINGS, takesWallColour, WALL_COLOURS, WINDOW_STYLES } from "../exterior/catalog";
import { compassSide, rearSideOf, ridgeAlongX, ridgeAxis, type StreetSide } from "../exterior/facing";
import { analyzeEnvelope } from "../geometry/envelope";
import { deriveLevelGeometry } from "../geometry/derive";
import type { PlanDocument } from "../plan/types";
import { setExteriorAppearance, type ExteriorChange } from "../project/exterior";
import { DOOR_COLOURS, EXTERIOR_STYLES, FRAME_FINISHES, ROOF_FINISHES, ROOF_FORMS, type Appearance } from "../project/schema";
import { addDormersOn, addOn, runAll, wallsFacing } from "./exteriorTools";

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
 */

const STREET_SIDES = ["front", "back", "left", "right"] as const;

const facingSchema = z.object({
  finish: z.enum(EXTERIOR_FINISHES),
  /** Only for render, painted brick and weatherboard; null for the finish's own colour. */
  colour: z.enum(WALL_COLOURS).nullable(),
});

export const photoReadingSchema = z.object({
  /** False when the picture isn't the outside of a house; nothing else is used then. */
  isHouse: z.boolean(),
  /** One or two plain sentences describing the house, shown to the user. */
  summary: z.string(),
  /** Floors above ground, counting rooms in the roof (dormers) as a floor only when they have their own full-height walls. */
  storeys: z.number().int().nullable(),
  /** The house's outline seen from above, as far as the photo shows it: a plain box, or with wings. */
  shape: z.enum(["rectangle", "L", "T", "U"]).nullable(),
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
  /** "door" is a canopy or small porch over the front door; "wide" runs along much of the front, like a veranda. */
  porch: z.object({ size: z.enum(["door", "wide"]), roof: z.enum(ELEMENT_ROOFS) }).nullable(),
  chimneys: z.array(z.object({ side: z.enum(STREET_SIDES) })),
  dormers: z.object({ side: z.enum(STREET_SIDES), count: z.number().int(), roof: z.enum(ELEMENT_ROOFS) }).nullable(),
  /** Things in the photo the app can't make yet (a bay window, a garage door, a balcony), as short phrases. */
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
    const gables = r.form === "gabled" && r.gables ? (r.gables === "front" ? ", gable to the street" : ", gables to the sides") : "";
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

  if (reading.windows) {
    const { style, shutters } = reading.windows;
    const commands: PlanCommand[] = doc.levels.flatMap((level) => {
      const outside = new Set(level.envelope.wallIds);
      return Object.values(level.openings)
        .filter((o) => o.kind === "window" && outside.has(o.wallId))
        .map((o): PlanCommand => ({ type: "updateOpening", openingId: o.id, changes: { style: style === "casement" ? null : style, shutters: shutters || null } }));
    });
    if (run(commands, "The windows")) matched.push(`${words(style)} windows${shutters ? " with shutters" : ""}`);
  }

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
    const width = reading.porch.size === "wide" ? Math.min(limits.width.max, Math.max(limits.width.default, Math.round(frontLength * 0.7 * 10) / 10)) : limits.width.default;
    const depth = reading.porch.size === "wide" ? 2 : limits.depth.default;
    const roof = reading.porch.roof;
    apply(
      addOn(doc, `${idPrefix}porch-`, 0, "porch", front, (wallId, offset) => ({ kind: "porch", wallId, offset, width, depth, roof }), width, true),
      `a ${reading.porch.size === "wide" ? "veranda-style" : roof} porch`,
    );
  }
  reading.chimneys.slice(0, 2).forEach((c, i) => {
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
    const top = analyzeEnvelope(doc.levels[doc.levels.length - 1]);
    const alongX = top.ok && ridgeAlongX(top.info.width, top.info.depth, look.gableFacing ? ridgeAxis(look.gableFacing, rear) : undefined);
    const gableHere = look.roofForm === "gabled" && top.ok && (facing === "east" || facing === "west") === alongX;
    if (look.roofForm !== "hipped" && look.roofForm !== "gabled") skipped.push("dormers (they need a pitched roof)");
    else if (gableHere) skipped.push(`dormers on ${where} (that's a gable end, with no roof slope to hold them)`);
    else apply(addDormersOn(doc, `${idPrefix}dormers-`, facing, n, ELEMENT_LIMITS.dormer.width.default, reading.dormers.roof), `${n} dormer${n > 1 ? "s" : ""} on ${where}`);
  }

  if (reading.storeys !== null && reading.storeys !== doc.levels.length) {
    skipped.push(`the photo's house has ${reading.storeys} floor${reading.storeys > 1 ? "s" : ""}; this one has ${doc.levels.length}`);
  }
  for (const note of reading.notMatched.slice(0, 6)) if (note.trim()) skipped.push(note.trim());
  return { document: doc, appearance: look, matched, skipped };
}
