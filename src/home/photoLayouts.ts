import type { PhotoReading } from "@/domain/agent/photoMatch";
import { runAll, wallsFacing } from "@/domain/agent/exteriorTools";
import { frontDoorCommands } from "@/domain/agent/frontDoor";
import type { HouseBrief } from "@/domain/brief/schema";
import { compassSide, rearSideOf } from "@/domain/exterior/facing";
import { deriveLevelGeometry } from "@/domain/geometry/derive";
import { attachGarages, detachGarages, garagesOf } from "@/domain/design/attachedGarage";
import { analyzeEnvelope } from "@/domain/geometry/envelope";
import { quarterTurn } from "@/domain/geometry/quarterTurn";
import type { Level, PlanDocument } from "@/domain/plan/types";
import { projectFromRooms } from "@/domain/project/fromRooms";
import { nextPlanLabel, type PlanVariant } from "@/domain/project/schema";

/**
 * The layouts for a house made from a photo, best front first. The planner
 * sizes a house from its rooms and has its own idea of a front, so a house
 * read as wide came out narrow, with its door in a corner. Here it's asked
 * for shallow and deep houses as well as its usual ones, each is tried
 * turned a quarter turn (a deep one's hall runs down its long side, which
 * makes a wide front with the door in the middle), and the ones whose
 * proportions and front door are nearest the photo's are kept.
 */

type Made = ReturnType<typeof projectFromRooms>;
type Options = Parameters<typeof projectFromRooms>[1];

/** The width of the front over the depth of the house, for each reading. */
const RATIO = { narrow: 0.75, medium: 1.3, wide: 1.9 } as const;
/** Where the front door is, as a share of the front from its left. */
const DOOR_AT = { left: 0.18, centre: 0.5, right: 0.82 } as const;
/**
 * What a plain layout gives up against one with the wings the photo was read
 * as having. On one storey the wing is most of what's seen from the street,
 * so it all but always wins; on two, a plain house with the right front can.
 */
const WINGLESS = { one: 1, more: 0.35 } as const;
/** The narrow and shallow plots asked for, m, first that works. Only to shape the house, never kept as its site. */
const SHAPING = [7.5, 8, 9, 10];

/** Where the front door is along the front, 0 at its left as seen from the street; null without one. */
export function frontDoorPlace(level: Level): number | null {
  const env = analyzeEnvelope(level);
  if (!env.ok) return null;
  const front = compassSide("front", rearSideOf(level));
  const walls = new Set(wallsFacing(level, front));
  const door = Object.values(level.openings).find((o) => o.kind === "door" && !o.garage && walls.has(o.wallId));
  if (!door) return null;
  const axis = deriveLevelGeometry(level).axes.get(door.wallId)!;
  const xs = Object.values(level.vertices).map((v) => v.x);
  const [lo, hi] = [Math.min(...xs), Math.max(...xs)];
  // Plans here have the street to the south, so left is west.
  return (axis.start.x + axis.dir.x * (door.offset + door.width / 2) - lo) / (hi - lo);
}

/** The house with a street-side front door, in place of the end door the hall had before it was turned. */
function withFrontDoor(document: PlanDocument, idPrefix: string, turned: boolean): PlanDocument {
  const ground = document.levels[0];
  const commands = frontDoorCommands(ground, `${idPrefix}door`);
  if (!commands.length) return document;
  const made = runAll(document, commands, idPrefix);
  if (!made.ok) return document;
  if (!turned) return made.document;
  // The way in moved to the front, so the hall's old one at the end goes.
  const sides = new Set([...wallsFacing(ground, "east"), ...wallsFacing(ground, "west")]);
  const spare = Object.values(ground.openings).filter((o) => o.kind === "door" && !o.garage && sides.has(o.wallId)).slice(0, 1);
  const tidied = runAll(made.document, spare.map((o) => ({ type: "deleteOpening" as const, openingId: o.id })), `${idPrefix}t-`);
  return tidied.ok ? tidied.document : made.document;
}

/** How far a layout's front is from the photo's: 0 is a match. */
function distance(document: PlanDocument, reading: PhotoReading): number {
  const env = analyzeEnvelope(document.levels[0]);
  const door = frontDoorPlace(document.levels[0]);
  const ratio = env.ok && reading.frontage ? Math.abs(Math.log(env.info.width / env.info.depth / RATIO[reading.frontage])) : 0;
  return ratio + (door === null ? 3 : reading.frontDoorAt ? 0.8 * Math.abs(door - DOOR_AT[reading.frontDoorAt]) : 0);
}

export function photoLayouts(brief: HouseBrief, options: Options, reading: PhotoReading): Made {
  const usual = projectFromRooms(brief, options);
  if (!usual.ok) return usual;
  const winged = brief.houseShape !== undefined && brief.houseShape !== "rectangle" && brief.houseShape !== "any";
  const wingless = winged ? (brief.storeys === 1 ? WINGLESS.one : WINGLESS.more) : 0;
  const made = [{ project: usual.project, plain: !winged }];
  const box = { ...brief, houseShape: "rectangle" as const };
  if (winged && reading.frontage) {
    const boxed = projectFromRooms(box, { ...options, idPrefix: `${options.idPrefix}b` });
    if (boxed.ok) made.push({ project: boxed.project, plain: true });
  }
  if (reading.frontage) {
    for (const side of ["maxWidth", "maxDepth"] as const) {
      for (const most of SHAPING) {
        const shaped = projectFromRooms(winged ? box : brief, { ...options, idPrefix: `${options.idPrefix}${side === "maxWidth" ? "n" : "s"}`, plot: { [side]: most } });
        if (!shaped.ok) continue;
        made.push({ project: shaped.project, plain: true });
        break;
      }
    }
  }
  const garages = garagesOf(brief);
  const candidates = made
    .flatMap(({ project, plain }) => project.plans.filter((p) => p.origin.kind === "generated").map((plan) => ({ plan, plain })))
    // A wing's place is part of its shape, so only plain houses turn.
    .flatMap(({ plan, plain }) => (plain && reading.frontage ? ([0, 1, -1] as const) : ([0] as const)).map((turns) => ({ plan, plain, turns })))
    .flatMap(({ plan, plain, turns }, i) => {
      const prefix = `${options.idPrefix}front${i}-`;
      let document = withFrontDoor(turns ? quarterTurn(detachGarages(plan.document), turns) : plan.document, prefix, turns !== 0);
      // A garage comes off to turn the house and goes back on facing the street.
      if (turns && Object.keys(plan.document.levels[0].extensions ?? {}).length) {
        const [again] = attachGarages([{ document: { ...document, id: `${prefix}plan` }, notes: [] }], garages);
        if (!again) return [];
        document = again.document;
      }
      return [{ plan, document, off: distance(document, reading) + (plain ? wingless : 0) }];
    })
    .sort((a, b) => a.off - b.off);

  // One of each size and front door: the same house twice is no choice.
  const seen = new Set<string>();
  const kept: typeof candidates = [];
  for (const c of candidates) {
    const env = analyzeEnvelope(c.document.levels[0]);
    const key = env.ok ? `${env.info.width.toFixed(1)}x${env.info.depth.toFixed(1)}:${(frontDoorPlace(c.document.levels[0]) ?? -1).toFixed(1)}` : `${kept.length}`;
    if (seen.has(key) || kept.length >= (options.count ?? 3)) continue;
    seen.add(key);
    kept.push(c);
  }
  const base = usual.project.plans.filter((p) => p.origin.kind !== "generated");
  const labels = base.map((p) => p.label);
  const plans = kept.map(({ plan, document }, i): PlanVariant => {
    const label = nextPlanLabel(labels);
    labels.push(label);
    const id = `${options.id}-${i + 1}`;
    return { ...plan, id, label, document: { ...document, id } };
  });
  return { ok: true, project: { ...usual.project, sizing: { footprint: "auto" }, plans: [...base, ...plans], activePlanId: plans[0]?.id ?? usual.project.activePlanId } };
}
