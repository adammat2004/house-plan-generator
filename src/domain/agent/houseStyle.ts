import type { PlanCommand } from "../commands";
import { ELEMENT_LIMITS } from "../exterior/catalog";
import { placeBalcony } from "../exterior/balcony";
import { extensionWallIds } from "../exterior/extensions";
import { compassSide, rearSideOf } from "../exterior/facing";
import { roomForShutters, shapeChanges } from "../exterior/windowShape";
import { deriveLevelGeometry } from "../geometry/derive";
import type { EnvelopeSide } from "../geometry/envelope";
import type { Id, Level, PlanDocument, Window } from "../plan/types";
import { applyExteriorPreset, EXTERIOR_PRESET_IDS, EXTERIOR_PRESETS, type ExteriorPresetId, type PartWidth, type StyleParts } from "../project/exterior";
import type { Appearance } from "../project/schema";
import { bayFits } from "./bays";
import { addDormersOn, addOn, gableEnd, runAll, wallsFacing } from "./exteriorTools";

/**
 * A whole style put on a house: its colours and roof, and the parts that make
 * it what it is (a portico, a balcony, stone under timber). Everything a
 * style builds is marked in its id, so the next style takes it off again and
 * leaves what people added themselves. Parts that don't fit are left out:
 * a style never fails.
 */

/** In the id of every porch, balcony, chimney and dormer a style put there. */
const MARK = "look-";
export const madeByStyle = (elementId: Id) => elementId.includes(MARK);
/** What to start a new id with so the part it's for is still known as a style's. */
export const markLike = (elementId: Id) => (madeByStyle(elementId) ? MARK : "");

/** The parts that came with the style a house is in, judged by the style its photos are asked for in, which outlasts a change of colour. */
function partsNow(appearance: Appearance | undefined): StyleParts {
  const id = EXTERIOR_PRESET_IDS.find((p) => EXTERIOR_PRESETS[p].parts && EXTERIOR_PRESETS[p].style === appearance?.exteriorStyle);
  return (id && EXTERIOR_PRESETS[id].parts) || {};
}

const outsideWindows = (level: Level): Window[] => {
  const outside = new Set(level.envelope.wallIds);
  return Object.values(level.openings).filter((o): o is Window => o.kind === "window" && outside.has(o.wallId));
};

export interface Restyled {
  document: PlanDocument;
  appearance: Appearance;
  /** What it built, as short phrases. */
  built: string[];
}

export function restyleHouse(document: PlanDocument, appearance: Appearance | undefined, id: ExteriorPresetId, idPrefix: string): Restyled {
  const look = applyExteriorPreset(appearance, id);
  const parts = EXTERIOR_PRESETS[id].parts ?? {};
  const was = partsNow(appearance);
  const built: string[] = [];
  let doc = document;
  let step = 0;
  const next = () => `${idPrefix}${MARK}${step++}-`;
  const run = (commands: PlanCommand[]): boolean => {
    if (!commands.length) return false;
    const result = runAll(doc, commands, next());
    if (result.ok) doc = result.document;
    return result.ok;
  };

  // Off with what the last style built. Windows last, as a balcony going puts one back.
  for (const level of document.levels) for (const element of Object.keys(level.elements ?? {})) if (madeByStyle(element)) run([{ type: "deleteElement", elementId: element }]);
  if (was.ground) {
    const walls = Object.values(doc.levels[0].walls).filter((w) => w.role === "external" && w.finish === was.ground!.finish && w.finishColour === was.ground!.colour);
    if (walls.length) run([{ type: "setWallFinish", wallIds: walls.map((w) => w.id), finish: null, colour: null }]);
  }

  // The ground floor's own facing goes under an upper floor; walls people faced themselves keep theirs.
  if (parts.ground && doc.levels.length > 1) {
    const walls = wallsFacing(doc.levels[0], undefined).filter((w) => !doc.levels[0].walls[w].finish);
    if (walls.length) run([{ type: "setWallFinish", wallIds: walls, finish: parts.ground.finish, colour: parts.ground.colour ?? null }]);
  }

  // One window at a time: one that can't take the style stays as it is. Glass walls stay glass walls.
  if (parts.windows || was.windows) {
    for (const [level, window] of doc.levels.flatMap((l) => outsideWindows(l).map((w) => [l, w] as const))) {
      const { style, shape, shutters } = window;
      const mine = was.windows;
      const glassWall = style === "panes" && mine?.style !== "panes";
      const want = parts.windows
        ? { style: glassWall ? style : parts.windows.style, shape: parts.windows.shape, shutters: parts.windows.shutters && !glassWall && roomForShutters(window, Object.values(level.openings), deriveLevelGeometry(level).axes.get(window.wallId)?.length ?? 0) }
        : { style: style === mine?.style ? undefined : style, shape: shape === mine?.shape ? undefined : shape, shutters: shutters && !mine?.shutters };
      run([
        {
          type: "updateOpening",
          openingId: window.id,
          changes: { style: !want.style || want.style === "casement" ? null : want.style, shutters: (want.shutters && !window.bay && !want.shape) || null, ...(window.bay || glassWall || want.shape === shape || shape === "round" ? {} : shapeChanges(window, want.shape ?? null)) },
        },
      ]);
    }
  }

  const rear = rearSideOf(doc.levels[0]);
  const side = (s: "front" | "left" | "right"): EnvelopeSide => compassSide(s, rear);
  const front = side("front");
  const lengthOn = (level: Level) => {
    const own = extensionWallIds(level);
    const axes = deriveLevelGeometry(level).axes;
    return Math.max(0, ...wallsFacing(level, front).filter((w) => !own.has(w)).map((w) => axes.get(w)?.length ?? 0));
  };
  const widthOf = (width: PartWidth, level: Level, limits: { min: number; max: number }) => {
    const length = lengthOn(level);
    const wanted = width === "front" ? length : width === "wide" ? length * 0.72 : Math.min(width, length);
    return Math.max(limits.min, Math.min(limits.max, Math.floor(wanted * 10) / 10));
  };

  if (parts.bay) {
    const { low, high } = bayFits(doc.levels, front, "left", true, true);
    if (low && run([low.command, ...(high ? [high.command] : [])])) built.push("a bay window");
  }

  if (parts.balcony && doc.levels.length > 1) {
    const level = doc.levels[1];
    const made = placeBalcony(doc, level, { walls: [wallsFacing(level, front)], width: widthOf(parts.balcony.width, level, ELEMENT_LIMITS.balcony.width), depth: parts.balcony.depth, balustrade: parts.balcony.balustrade }, next());
    if (typeof made !== "string" && run(made.commands)) built.push("a balcony");
  }

  const add = (result: ReturnType<typeof addOn>, what: string): boolean => {
    if (!result.ok || result.kind !== "change") return false;
    doc = result.document;
    built.push(what);
    return true;
  };
  if (parts.porch) {
    const { style, roof, depth } = parts.porch;
    const length = lengthOn(doc.levels[0]);
    const asked = widthOf(parts.porch.width, doc.levels[0], ELEMENT_LIMITS.porch.width);
    // A portico that would leave only a strip of the front bare takes all of it.
    const wide = style === "portico" && length - asked < 3 ? widthOf("front", doc.levels[0], ELEMENT_LIMITS.porch.width) : asked;
    const what = style === "portico" ? "a portico" : style === "veranda" ? "a veranda" : style === "canopy" ? "a canopy over the door" : "a porch";
    // Narrower where something already stands along the front.
    for (const width of [wide, 4, ELEMENT_LIMITS.porch.width.default].filter((w, i) => !i || w < wide))
      if (add(addOn(doc, next(), 0, "porch", front, (wallId, offset) => ({ kind: "porch", wallId, offset, width, depth, roof, ...(style ? { style } : {}) }), width, true), what)) break;
  }
  const { width, depth } = ELEMENT_LIMITS.chimney;
  for (const s of parts.chimneys?.sides ?? []) add(addOn(doc, next(), 0, "chimney", side(s), (wallId, offset) => ({ kind: "chimney", wallId, offset, width: width.default, depth: depth.default, finish: parts.chimneys!.finish }), width.default, false), "a chimney");
  const top = doc.levels[doc.levels.length - 1];
  if (parts.dormers && !gableEnd(doc, look, front) && !Object.values(top.elements ?? {}).some((e) => e.kind === "dormer"))
    for (let n = parts.dormers; n > 0; n--) if (add(addDormersOn(doc, next(), front, n, 1.3, "gabled"), n > 1 ? `${n} dormers` : "a dormer")) break;

  return { document: doc, appearance: look, built: [...new Set(built)] };
}
