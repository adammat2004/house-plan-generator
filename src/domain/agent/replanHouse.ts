import { validateDocument } from "../commands";
import type { RoomPick } from "../brief/rooms";
import { BRIEF_LIMITS, withPicks, type HouseBrief, type HouseShape } from "../brief/schema";
import { attachGarages, plotBeside } from "../design/attachedGarage";
import { addFilledFloor } from "../design/fillFloor";
import type { PlotLimits } from "../design/footprint";
import type { PlanCandidate, PlanningResult } from "../design/planner";
import { isGrand } from "../design/grandPlanner";
import { repeats } from "../design/select/pick";
import { planLayouts } from "../design/stripPlanner";
import { houseOutline } from "../exterior/extensions";
import { analyzeEnvelope } from "../geometry/envelope";
import { describeOutline } from "../geometry/outlineDescription";
import { polygonArea } from "../geometry/polygons";
import { floorsOf } from "../plan/levels";
import type { PlanDocument, RoomType } from "../plan/types";
import type { Site } from "../project/site";
import type { SiteFit } from "../site/fit";
import { garageFronts } from "../exterior/grounds";
import { carryGarden } from "./carryGarden";
import { carryExterior, carryInterior } from "./carryOver";
import { runAll } from "./exteriorTools";
import { keepOpenings, sameOutside } from "./keepOutside";
import { planGarages } from "./houseGarages";
import { assessHouseSense } from "../design/houseSense";
import { bedless, bedsForAll, missingFurniture, seatOpenPlans } from "./seating";
import { briefForChange, countRooms, picksOfHouse, type RoomCounts, type RoomsChange } from "./houseRooms";

/**
 * Lays a whole house out again for a changed list of rooms: the planners
 * make new layouts for the rooms it has with the change made, and the one
 * that keeps most of what was chosen for the house is dressed in it. The
 * house's look (its roof and overall finish) isn't part of a plan, so it
 * stays as it is.
 */

/** How the project sizes its houses: from the rooms, within a plot, or as drawn. */
export interface HouseSizing {
  footprint: "source" | "auto";
  plot?: PlotLimits;
  /** On a traced site: where a house may go. */
  fit?: SiteFit;
}

export interface ReplanRequest {
  document: PlanDocument;
  brief: HouseBrief;
  sizing?: HouseSizing;
  roofForm?: "flat" | "hipped" | "gabled";
  /** The plot, so what's in the garden stays on it. */
  site?: Site;
  change: Omit<RoomsChange, "storeys"> & { storeys?: 1 | 2 | 3 };
  /** Asked for another arrangement of the same rooms. */
  different?: boolean;
  /** The user asked for, or agreed to, a change to the size or shape of the house. */
  outsideMayChange?: boolean;
  /** The user would rather have poor rooms than a bigger house. */
  tightIsFine?: boolean;
  idPrefix: string;
}

export type ReplanResult =
  | {
      ok: true;
      document: PlanDocument;
      brief: HouseBrief;
      kept: string[];
      lost: string[];
      /** Compromises the planner made. */
      notes: string[];
      made: RoomCounts & { storeys: number };
      /** Set when the house kept its outside: the windows and doors that couldn't stay just as they were. */
      openingsChanged?: string[];
      /** Rooms that came out small, narrow or without a bed where the house had none like that. */
      tight: string[];
    }
  | { ok: false; code: string; message: string };

/** Layouts compared for how much of the house they keep. */
const LAYOUTS = 3;

/** Rooms added downstairs when a two-storey house needs one more there to stand up, with how they're said. */
const FILLERS: ReadonlyArray<[RoomPick, string]> = [["utility", "A utility room"], ["office", "An office"]];

/** A house longer than this many times its width is mostly corridor. */
const LONG = 1.8;
/** How much smaller a house has to get for a room nobody asked for to be worth adding. */
const WORTH_A_ROOM = 0.8;

/** This many poor rooms more than the house had is squeezing them in, which nobody asked for. */
const SQUEEZED = 2;
const LIVED_IN: ReadonlySet<RoomType> = new Set(["bedroom", "primary_bedroom", "living", "kitchen", "kitchen_dining", "dining"]);

/** What's poor about a house's rooms: how many of those lived in are too small or narrow or can't take a bed, and what to say about them and the rest. */
function tightness(document: PlanDocument): { rooms: number; said: string[] } {
  const types = new Map(document.levels.flatMap((l) => Object.values(l.rooms).map((r) => [r.id, r.type] as const)));
  const { findings } = assessHouseSense(document);
  const shape = findings.filter((f) => f.rule === "room_shape");
  const noBed = bedless(document);
  const poor = new Set([...shape.flatMap((f) => f.roomIds).filter((id) => LIVED_IN.has(types.get(id)!)), ...noBed.map((r) => r.id)]);
  return { rooms: poor.size, said: [...noBed.map((r) => `${r.name} has no space for a bed.`), ...shape.map((f) => f.message), ...findings.filter((f) => f.rule === "master_largest").map((f) => f.message)] };
}

const fail = (code: string, message: string): ReplanResult => ({ ok: false, code, message });

export function replanHouse(request: ReplanRequest): ReplanResult {
  const { brief, idPrefix } = request;
  const pinned = floorsOf(request.document).flatMap((l) => Object.values(l.rooms)).filter((r) => r.locked);
  if (pinned.length) return fail("room-pinned", `${pinned.map((r) => r.name).join(" and ")} ${pinned.length > 1 ? "are" : "is"} pinned, and laying the house out again would move ${pinned.length > 1 ? "them" : "it"}. Ask the user to unpin first.`);

  // Garages are settled apart from the other rooms: the ones built on stay, go or are added after the layout is made.
  const { unplanned, picks } = picksOfHouse(request.document);
  const garages = planGarages(request.document, picks, request.change.rooms, idPrefix);
  const { basement: _dug, ...document } = garages.from;
  void _dug;
  // A house keeps its basement, laid out afresh under the new plan, unless it's asked to go.
  const basement = request.change.basement ?? !!request.document.basement;
  const change = { ...request.change, rooms: garages.rooms, basement };
  const house = { picks: garages.picks, unplanned };
  const storeys = change.storeys ?? (Math.min(3, document.levels.length) as 1 | 2 | 3);
  const wanted = briefForChange(brief, house.picks, { ...change, storeys });
  if (!wanted.bedrooms && !wanted.requiredSpaces.length) return fail("invalid", "The house has no rooms to lay out yet. Give the rooms it should have.");
  // The everyday planners lay out two floors; a third is filled on top, with its share of the bedrooms. Mansions are planned on all three.
  const onTop = storeys === 3 && !isGrand({ ...wanted, storeys: 2 }) ? Math.max(1, Math.floor(wanted.bedrooms / 3)) : 0;
  const planned = onTop
    ? briefForChange(brief, house.picks, { ...change, storeys: 2, bedrooms: Math.max(1, wanted.bedrooms - onTop), bathrooms: Math.max(1, wanted.bathrooms - 1) })
    : wanted;

  // The size asked for is the house's own; a brief's covers its garages as well.
  const asBrief = (b: HouseBrief): HouseBrief => ({
    ...withPicks(b, { ...b.rooms, ...garages.outside }),
    ...(b.targetArea ? { targetArea: Math.min(BRIEF_LIMITS.maxTargetArea, b.targetArea + garages.area) } : {}),
  });
  const sizing = request.sizing?.plot ? { ...request.sizing, plot: plotBeside(request.sizing.plot, garages.add) } : request.sizing;
  request = { ...request, sizing };

  const extensions = Object.keys(document.levels[0].extensions ?? {});
  // Asking for rooms isn't asking for another house: the outside changes only when that's asked for.
  const outsideStays = !request.outsideMayChange && change.shape === undefined && change.targetArea === undefined && storeys === document.levels.length;
  const bare = runAll(document, extensions.map((extensionId) => ({ type: "deleteExtension" as const, extensionId })), `${idPrefix}bare-`);
  const source = bare.ok ? bare.document : document;
  let attempt = planFor(source, planned, request, change.shape, outsideStays);
  if (outsideStays && !attempt.candidates.length) return outsideWouldChange();
  let added: RoomPick | null = null;
  if (!outsideStays && storeys > 1 && (!attempt.candidates.length || sprawls(attempt.candidates[0].document))) {
    // An open plan alone can be too little to stand a floor of bedrooms on, or only as one long, thin house;
    // one more room downstairs often settles it.
    const alone = attempt.candidates[0]?.document;
    let smallest = alone ? groundArea(alone) * WORTH_A_ROOM : Infinity;
    for (const [room, name] of FILLERS) {
      if (planned.rooms?.[room]) continue;
      const fuller = planFor(source, withPicks(planned, { ...planned.rooms, [room]: 1 }), request, change.shape);
      if (!fuller.candidates.length || groundArea(fuller.candidates[0].document) >= smallest) continue;
      smallest = groundArea(fuller.candidates[0].document);
      const without = alone ? `the house would be ${houseSize(alone)}` : "the ground floor is too small to carry the bedrooms";
      attempt = { ...fuller, notes: [...fuller.notes, `${name} is added downstairs: without it ${without}.`] };
      added = room;
    }
  }
  if (!attempt.candidates.length) return fail("does-not-fit", attempt.message);

  const previous = [document, source];
  const fresh = request.different ? attempt.candidates.filter((c) => !repeats(c.document, previous)) : attempt.candidates;
  if (!fresh.length) return fail("no-change", "There's no different layout for these rooms. Change the rooms, the shape or the number of floors to get one.");

  let best: { lost: number; cost: number; result: Extract<ReplanResult, { ok: true }> } | null = null;
  let problem = "";
  const before = tightness(document);
  for (const [i, candidate] of fresh.slice(0, LAYOUTS).entries()) {
    const prefix = `${idPrefix}l${i}-`;
    const notes = [...attempt.notes, ...candidate.notes];
    let made = { ...candidate.document, id: document.id, name: document.name };
    if (onTop) {
      const raised = addFilledFloor(made, `${prefix}top`, { bedrooms: onTop });
      if (!raised.ok || !raised.filled) {
        problem = "There's no space for stairs up to a third floor with rooms round them.";
        continue;
      }
      made = raised.document;
    }
    made = seatOpenPlans(made, `${prefix}s`);
    const same = outsideStays ? sameOutside(source, made) : null;
    if (outsideStays && !same) continue;
    const openings = same && keepOpenings(source, made, same, `${prefix}w`);
    const outside = carryExterior(document, openings?.document ?? made, `${prefix}o`, request.roofForm, same);
    if (outsideStays && outside.lost.length) {
      problem = `It would mean losing ${outside.lost.join(" and ")}.`;
      continue;
    }
    if (openings?.note) notes.push(openings.note);
    // New garages go on last, so nothing carried over is fitted round them.
    const [parked] = attachGarages([{ document: outside.document, notes: [] as string[] }], garages.add, { idPrefix: `${prefix}new`, roof: request.roofForm ?? "flat" });
    if (!parked) {
      problem = `There's no side of the house with room for ${garages.add.length > 1 ? "those garages" : `a ${garages.add[0].cars === 2 ? "double" : "single"} garage`}.`;
      continue;
    }
    notes.push(...parked.notes);
    // The garden goes round the house as it ends up, garages and all.
    let grown = parked.document;
    let step = 0;
    const garden = carryGarden(
      document,
      () => grown,
      (commands) => {
        const put = runAll(grown, commands, `${prefix}y${step++}-`);
        if (put.ok) grown = put.document;
        return put.ok;
      },
      { site: request.site, garages: garageFronts(request.document.levels[0]) },
    );
    const inside = carryInterior({ ...document, ...(request.document.basement ? { basement: request.document.basement } : {}) }, grown, `${prefix}i`, outside.rooms);
    inside.document = bedsForAll(inside.document, `${prefix}b`);
    const issues = validateDocument(inside.document);
    if (issues.length) {
      problem = issues[0].message;
      continue;
    }
    const now = tightness(inside.document);
    const more = Math.max(0, now.rooms - before.rooms);
    const tight = now.said.length > before.said.length ? now.said : [];
    if (outsideStays && !request.tightIsFine && more >= SQUEEZED) {
      problem = `They'd only squeeze in: ${tight.join(" ")}`;
      continue;
    }
    // Another layout may still take a new garage on the side the old one was.
    const moved = garages.add.flatMap((g, n) => (g.side && parked.sides[n] !== g.side ? [`the garage's place on the ${g.side} (it's on the ${parked.sides[n]} now)`] : []));
    const lost = [...house.unplanned.map((r) => `the ${r.name.toLowerCase()} (layouts can't include one)`), ...outside.lost, ...moved, ...garden.lost, ...inside.lost, ...missingFurniture(document, inside.document)];
    const cost = (openings?.cost ?? 0) + more * 3;
    if (best && (best.lost < lost.length || (best.lost === lost.length && best.cost <= cost))) continue;
    best = {
      lost: lost.length,
      cost,
      result: { ok: true, document: inside.document, brief: asBrief(added ? withPicks(wanted, { ...wanted.rooms, [added]: 1 }) : wanted), kept: [...outside.kept, ...garden.kept, ...inside.kept], lost, notes: [...new Set(notes)], made: { ...countRooms(inside.document), storeys: inside.document.levels.length }, tight, ...(openings ? { openingsChanged: openings.changed } : {}) },
    };
    if (!lost.length && !cost) break;
  }
  if (best) return best.result;
  if (outsideStays) return outsideWouldChange(problem);
  return fail("does-not-fit", problem || "No layout of those rooms works.");

  function outsideWouldChange(why = ""): ReplanResult {
    const [alone] = planFor(source, planned, request, undefined).candidates;
    const size = alone && !sameOutside(source, alone.document) ? ` Laid out afresh it would be ${houseSize(alone.document)} outside, where it's ${houseSize(source)} now.` : "";
    return fail("outside-would-change", `Nothing was changed: those rooms don't fit inside the house without changing its outside.${why ? ` ${why}` : ""}${size} Don't change the outside unasked. Tell the user, and ask whether to change the size of the house, or offer something that leaves it standing: squeezing them in all the same (tightIsFine) if the rooms are only too small, giving a room it has a new use, an extension or another floor.`);
  }
}

/** Layouts for a brief: in the house as drawn where the project keeps it, else sized from the rooms, in the house's own shape first. */
function planFor(source: PlanDocument, brief: HouseBrief, request: ReplanRequest, asked: HouseShape | undefined, insideOnly = false): { candidates: PlanCandidate[]; notes: string[]; message: string } {
  const { sizing, idPrefix } = request;
  const env = analyzeEnvelope(source.levels[0]);
  const drawn = env.ok ? describeOutline(env.info).shape : null;
  const own: HouseShape = drawn === "L" || drawn === "T" || drawn === "U" ? drawn : "rectangle";
  const plan = (footprint: "source" | "auto", shape: HouseShape, n: number): PlanningResult => {
    const shaped = { ...brief, houseShape: shape };
    return planLayouts({
      intent: { action: "generate_layouts", brief: shaped, count: request.different ? LAYOUTS + 2 : LAYOUTS, ...(footprint === "auto" ? { footprint, ...(sizing?.plot ? { plot: sizing.plot } : {}) } : {}) },
      source,
      brief: shaped,
      idPrefix: `${idPrefix}t${n}`,
      instructionsRead: true,
      ...(footprint === "auto" && sizing?.fit ? { site: sizing.fit } : {}),
    });
  };
  const notes: string[] = [];
  let message = "";
  if (insideOnly || (sizing?.footprint !== "auto" && !asked && !brief.targetArea)) {
    const kept = plan("source", own, 0);
    if (kept.candidates.length || insideOnly) return { candidates: kept.candidates, notes, message: kept.issues[0]?.message ?? message };
    notes.push("The house changed size, as these rooms don't fit the one that was drawn.");
  }
  const shapes: HouseShape[] = asked ? [asked] : own === "rectangle" ? ["rectangle", "any"] : [own, "rectangle"];
  for (const [i, shape] of shapes.entries()) {
    const made = plan("auto", shape, i + 1);
    if (made.candidates.length) {
      if (i > 0) notes.push(own === "rectangle" ? "The house has a new shape, as these rooms don't fit a plain rectangle." : `The house is a plain rectangle now, as these rooms don't fit one that's ${own}-shaped.`);
      return { candidates: made.candidates, notes, message };
    }
    message = made.issues[0]?.message ?? message;
  }
  return { candidates: [], notes, message: message || "No layout fits these rooms." };
}

/** The ground a house's own ground floor covers, m². */
export function groundArea(document: PlanDocument): number {
  const outline = houseOutline(document.levels[0]);
  return outline ? polygonArea({ outer: outline.ring, holes: [] }) : 0;
}

function sprawls(document: PlanDocument): boolean {
  const env = analyzeEnvelope(document.levels[0]);
  return env.ok && Math.max(env.info.width, env.info.depth) > LONG * Math.min(env.info.width, env.info.depth);
}

/** The outside size of a house's own ground floor, extensions and garages built on left out as in `groundArea`, in words. */
export function houseSize(document: PlanDocument): string | null {
  const outline = houseOutline(document.levels[0]);
  if (!outline) return null;
  const xs = outline.ring.map((p) => p.x);
  const ys = outline.ring.map((p) => p.y);
  return `${(Math.max(...xs) - Math.min(...xs)).toFixed(1)} × ${(Math.max(...ys) - Math.min(...ys)).toFixed(1)} m`;
}
