import { applyCommand } from "../commands/apply";
import type { PlanCommand, PlanIssue } from "../commands/types";
import { validateDocument } from "../commands/validate";
import { furnishPlanCommand } from "../furniture/furnish";
import { furnitureInRoom } from "../furniture/layout";
import { deriveLevelGeometry, openingHostIntervals } from "../geometry/derive";
import { analyzeEnvelope } from "../geometry/envelope";
import { EPS, roundToPrecision } from "../geometry/numeric";
import { steppedRings } from "../geometry/stepped";
import { levelKeepOut, levelStairs, staircasePlan, staircasesOf, type StairPlan } from "../geometry/stairs";
import type { Rect } from "../geometry/vector";
import { PRIVATE_ROOMS, PRIVATE_WINDOW, windowRooms } from "../agent/windowRooms";
import { DOOR_PRESET } from "../plan/defaults";
import { levelView, spliceLevel } from "../plan/levels";
import type { Id, Level, Opening, PlanDocument, Point2, Staircase } from "../plan/types";
import { roomAtPoint, roomConnections, roomRegion, roomWalls } from "./analysis";
import { assessHouseSense } from "./houseSense";
import { planLanding } from "./landingPlanner";
import { emitLayout, fitOpening, WINDOW_WIDTH } from "./layoutEmitter";
import { bothWays, displacedText, makeWay, makeWayCommand, NOTHING_DISPLACED, type Displaced } from "./makeWay";
import { ROOM_RULES } from "./roomRules";
import { hardCount } from "./sense";
import { stairRecesses } from "./stairHall";
import { rectInRing, stairSpots, type Altered, type StairSpot } from "./stairSpots";
import type { LabeledRoom, LayoutPlan } from "./wingLayout";

/**
 * A new floor that arrives ready to use: stairs up from the house as it is,
 * a landing round the top of them, and bedrooms, bathrooms and a study off
 * it, with doors, windows and furniture. The floor below keeps its rooms, but
 * one beside the hall may give up a corner so the stairs can go up from the
 * hall, and furniture in the way moves, or goes if there's no space.
 *
 * Stairs that already reach the floor below carry on up where they can.
 * Otherwise every sensible spot for new ones is tried with the layouts it
 * allows above, and the best few are built and judged as whole houses.
 */

export interface FilledFloor {
  document: PlanDocument;
  levelId: Id;
  /** Whether it has rooms and stairs; when not, it's the bare floor. */
  filled: boolean;
  /** The rooms on it, the landing aside. */
  rooms: string[];
  /** Where the stairs go up from, when they're new. */
  stairsIn?: string;
  /** The room below that gave up space for them, and its clear floor now, m²: none if it's gone. */
  spaceFrom?: { name: string; area: number };
  /** The rooms below whose door was moved for them. */
  doorsMoved?: string[];
  /** Furniture below that made way for new stairs. */
  displaced: Displaced;
}

/** Most layouts built and judged. */
const BUILDS = 6;
/** Most places for the stairs with a layout above kept to build from, best first. */
const PAIRS = 16;
/** Places for the stairs tried before settling for what's found, when it's good. */
const ENOUGH = 14;
/** How much better a place for the stairs has to be to try harder for a layout above it, and how many are tried. */
const BETTER = 3;
const TRIES = 4;
/** What carrying the existing stairs up is worth against new ones elsewhere. */
const CARRY_ON = -3;

/** A landing up to this size, or a seventh of the floor (a fifth where it runs into wings), is only what it needs, m². */
const LANDING = 14;
/** A landing bigger than this, and than about a fifth of the floor, is wasting it, m². */
const BIG_LANDING = 20;
const landingArea = (plan: LayoutPlan) => plan.rooms.filter((r) => r.kind === "hall").reduce((sum, r) => sum + r.rects.reduce((a, q) => a + (q.maxX - q.minX) * (q.maxY - q.minY), 0), 0);

export interface Climb {
  plan: StairPlan;
  command: (toLevelId: Id, id: Id) => PlanCommand;
  cost: number;
  roomId?: Id;
  /** The house changed to make a place for the stairs. */
  altered?: Altered;
}

/** The ways up to the top floor: the stairs below carried on, then new ones. */
export function climbsTo(doc: PlanDocument, prefix: string): Climb[] {
  const top = doc.levels[doc.levels.length - 1];
  const below = doc.levels[doc.levels.length - 2];
  const env = analyzeEnvelope(top);
  if (!env.ok) return [];
  const existing = levelStairs(doc, top.id);
  if (existing.length) return existing.map(({ staircase, plan }) => ({ plan, cost: CARRY_ON, command: () => ({ type: "updateStairs", staircaseId: staircase.id, changes: {} }) }));
  const carried = staircasesOf(doc)
    .filter((s) => s.toLevelId === below.id)
    .flatMap((s): Climb[] => {
      const longer = { ...s, toLevelId: top.id };
      const plan = staircasePlan(doc, longer);
      if (![...plan.footprint, plan.arrival].every((r) => rectInRing(r, env.info.insideRing))) return [];
      const command: PlanCommand = { type: "updateStairs", staircaseId: s.id, changes: { toLevelId: top.id } };
      return applyCommand(doc, command).ok ? [{ plan, cost: CARRY_ON, command: () => command }] : [];
    });
  if (carried.length) return carried;
  const from = doc.levels.length - 2;
  return [...stairSpots(doc, from, prefix), ...stairRecesses(doc, from, prefix)]
    .map((spot) => ({
      plan: spot.plan,
      // Losing a dining table costs more than a worse place for the stairs. A room given up is already charged for with what's in it.
      cost: spot.cost + (spot.altered?.gone ? 0 : wayFor(doc, spot, "way").loss),
      roomId: spot.roomId,
      altered: spot.altered,
      command: (toLevelId: Id, id: Id): PlanCommand => ({ type: "addStairs", staircase: { ...spot.staircase, id, toLevelId } as Staircase }),
    }))
    .sort((a, b) => a.cost - b.cost);
}

/** How the furniture below makes way for new stairs, in the room they go up from and those changed for them. */
function wayFor(doc: PlanDocument, { plan, roomId, altered }: Pick<StairSpot, "plan" | "roomId" | "altered">, prefix: string) {
  const before = doc.levels[doc.levels.length - 2];
  const below = (altered?.document ?? doc).levels[doc.levels.length - 2];
  const { bodies, zones } = levelKeepOut(doc, below.id);
  const keepOut = { bodies: [...bodies, ...plan.footprint], zones: [...zones, plan.departure] };
  const rooms = [{ roomId, rects: [...plan.footprint, plan.departure] }, ...(altered?.cleared ?? [])];
  return rooms.map(({ roomId: id, rects }, i) => makeWay(below, id, rects, keepOut, `${prefix}${i}`, furnitureInRoom(before, id))).reduce(bothWays);
}

/** Rooms named on from the rest of the house: "Master bedroom" once, then "Bedroom 2", "Bathroom 2" and so on. */
function named(rooms: LabeledRoom[], doc: PlanDocument, top: Id): LabeledRoom[] {
  const used = new Set(doc.levels.filter((l) => l.id !== top).flatMap((l) => Object.values(l.rooms).map((r) => r.name.toLowerCase())));
  const master = doc.levels.some((l) => l.id !== top && Object.values(l.rooms).some((r) => r.type === "primary_bedroom")) || rooms.some((r) => r.type === "primary_bedroom");
  const next = (base: string): string => {
    const numbered = base === "Bedroom";
    // "Bedroom 1" where they're numbered from the start; the others only once there are two.
    for (let n = numbered && master ? 2 : 1; ; n++) {
      const name = n === 1 && !numbered ? base : `${base} ${n}`;
      const taken = used.has(name.toLowerCase()) || (n === 1 && !numbered && used.has(`${base.toLowerCase()} 1`));
      if (taken) continue;
      used.add(name.toLowerCase());
      return name;
    }
  };
  // Biggest first, so the numbers read as people would give them.
  const names = new Map<string, string>();
  const size = (r: LabeledRoom) => r.rects.reduce((sum, q) => sum + (q.maxX - q.minX) * (q.maxY - q.minY), 0);
  for (const r of [...rooms].sort((a, b) => size(b) - size(a))) {
    if (r.kind === "hall") continue;
    if (r.type === "primary_bedroom") {
      names.set(r.key, "Master bedroom");
    } else names.set(r.key, next(r.name));
  }
  return rooms.map((r) => ({ ...r, name: names.get(r.key) ?? r.name }));
}

/**
 * The windows the floor came with (over the ones below) put back round its
 * new walls: where they were if they clear every wall, else slid along or
 * narrowed within the room they're mostly in. `kept` counts those that
 * stayed exactly in line.
 */
function restoreWindows(level: Level, windows: readonly Opening[]): { level: Level; kept: number } {
  const geometry = deriveLevelGeometry(level);
  const openings = { ...level.openings };
  let kept = 0;
  for (const w of windows) {
    const others = Object.values(openings).filter((o) => o.wallId === w.wallId);
    let best: { offset: number; width: number; cost: number } | null = null;
    for (const [a, b] of openingHostIntervals(geometry, w.wallId)) {
      const exact = w.offset >= a - EPS && w.offset + w.width <= b + EPS;
      const [lo, hi] = exact ? [a, b] : [a + 0.1, b - 0.1];
      const width = roundToPrecision(Math.min(w.width, hi - lo));
      if (width < Math.min(w.width, 0.5) - EPS || width < w.width * 0.5) continue;
      const offset = roundToPrecision(Math.min(Math.max(w.offset + (w.width - width) / 2, lo), hi - width));
      const cost = Math.abs(offset + width / 2 - w.offset - w.width / 2) + (w.width - width);
      if (cost > w.width || others.some((o) => offset < o.offset + o.width + 0.1 && o.offset < offset + width + 0.1)) continue;
      if (!best || cost < best.cost) best = { offset, width, cost };
    }
    if (!best) continue;
    if (best.cost < 0.01) kept++;
    openings[w.id] = { ...w, offset: best.offset, width: best.width };
  }
  return { level: { ...level, openings }, kept };
}

/** A window for every room (or every one of `only`) that should have one and got none from the floor below. */
export function addMissingWindows(doc: PlanDocument, levelId: Id, prefix: string, only?: ReadonlySet<Id>): PlanDocument {
  let next = doc;
  let n = 0;
  for (const room of Object.values(doc.levels.find((l) => l.id === levelId)!.rooms)) {
    const size = ROOM_RULES[room.type].window;
    if (size === "none" || (only && !only.has(room.id))) continue;
    const level = next.levels.find((l) => l.id === levelId)!;
    const walls = roomWalls(level, room.id).filter((w) => w.external);
    if (walls.some((w) => Object.values(level.openings).some((o) => o.kind === "window" && o.wallId === w.wallId && opensInto(level, o, room.id)))) continue;
    const geometry = deriveLevelGeometry(level);
    const runs = walls
      .flatMap((w) => {
        const axis = geometry.axes.get(w.wallId);
        if (!axis) return [];
        const horizontal = axis.orientation === "horizontal";
        return [{ horizontal, line: axis.line, lo: w.from, hi: w.to, inside: room.seed }];
      })
      .sort((a, b) => b.hi - b.lo - (a.hi - a.lo));
    for (const run of runs) {
      const opening = fitOpening(level, run, "window", WINDOW_WIDTH[size], 0.6, size, `${prefix}-n${++n}`);
      const result = opening && applyCommand(next, { type: "addOpening", opening });
      if (!result || !result.ok) continue;
      next = result.document;
      break;
    }
  }
  return next;
}

/** Bathrooms get small, high windows, centred where the one lined up over the floor below would be. */
function keepPrivate(doc: PlanDocument, levelId: Id): PlanDocument {
  const level = doc.levels.find((l) => l.id === levelId)!;
  let next = doc;
  for (const [id, roomId] of windowRooms(level)) {
    const w = level.openings[id];
    if (!PRIVATE_ROOMS.has(level.rooms[roomId].type) || w.width <= PRIVATE_WINDOW.max) continue;
    const { width, height, sillHeight } = PRIVATE_WINDOW;
    const result = applyCommand(next, { type: "updateOpening", openingId: id, changes: { offset: roundToPrecision(w.offset + (w.width - width) / 2), width, height, sillHeight, bay: null } });
    if (result.ok) next = result.document;
  }
  return next;
}

/** Whether an outside wall's opening is in this room. */
function opensInto(level: Level, o: Opening, roomId: Id): boolean {
  const axis = deriveLevelGeometry(level).axes.get(o.wallId);
  if (!axis) return false;
  const s = o.offset + o.width / 2;
  const dir = { x: (axis.end.x - axis.start.x) / axis.length, y: (axis.end.y - axis.start.y) / axis.length };
  const p: Point2 = { x: axis.start.x + dir.x * s, y: axis.start.y + dir.y * s };
  const reach = axis.wall.thickness / 2 + 0.1;
  return [1, -1].some((k) => roomAtPoint(level, { x: p.x + axis.normal.x * reach * k, y: p.y + axis.normal.y * reach * k }) === roomId);
}

/** The biggest bedroom is the master, once any bays and notches have been shared out between the rooms beside them. */
function crownMaster(doc: PlanDocument, levelId: Id): PlanDocument {
  const level = doc.levels.find((l) => l.id === levelId)!;
  const area = (id: Id) => roomRegion(level, id)?.clearArea ?? 0;
  const master = Object.values(level.rooms).find((r) => r.type === "primary_bedroom");
  const biggest = Object.values(level.rooms).filter((r) => r.type === "bedroom").sort((a, b) => area(b.id) - area(a.id))[0];
  if (!master || !biggest || area(biggest.id) <= area(master.id) + 0.1) return doc;
  let next = doc;
  for (const [room, as] of [[master, biggest], [biggest, master]] as const) {
    const result = applyCommand(next, { type: "updateRoom", roomId: room.id, changes: { name: as.name, type: as.type } });
    if (!result.ok) return doc;
    next = result.document;
  }
  return next;
}

export interface Built {
  document: PlanDocument;
  hard: number;
  score: number;
}

/** One layout built on the bare top floor of the house, with the stairs up to it; null if it doesn't build. With `asNamed`, the plan has chosen the master and every name already. */
export function build(doc: PlanDocument, climb: Climb, plan: LayoutPlan, wasted: number, prefix: string, asNamed = false): Built | null {
  const top = doc.levels[doc.levels.length - 1];
  const windows = Object.values(top.openings).filter((o) => o.kind === "window");
  const bare = { ...levelView(doc, top.id), staircases: undefined, levels: [{ ...top, openings: {} }] };
  const rooms = (asNamed ? plan.rooms : named(plan.rooms, doc, top.id)).map((r) => ({ ...r, window: "none" as const }));
  const a: Rect = climb.plan.arrival;
  const emitted = emitLayout(bare, { ...plan, rooms }, {
    prefix: `${prefix}u`,
    hallWidth: 1,
    doorWidth: DOOR_PRESET.width,
    naturalLight: false,
    upper: true,
    doorAvoid: climb.plan.footprint,
    windowsLater: true,
    wayIn: { x: (a.minX + a.maxX) / 2, y: (a.minY + a.maxY) / 2 },
  });
  if (!emitted.ok) return null;
  const restored = restoreWindows(emitted.document.levels[0], windows);
  let next: PlanDocument = spliceLevel(doc, top.id, { ...emitted.document, levels: [restored.level] });
  if (!asNamed) next = crownMaster(next, top.id);
  next = addMissingWindows(next, top.id, `${prefix}w`);
  next = keepPrivate(next, top.id);
  const climbed = applyCommand(next, climb.command(top.id, `${prefix}stairs`));
  if (!climbed.ok) return null;
  next = climbed.document;
  if (validateDocument(next).length) return null;
  const sense = assessHouseSense(next);
  const inLine = windows.length ? restored.kept / windows.length : 1;
  return { document: next, hard: hardCount(sense.findings), score: sense.score - (plan.score + wasted) * 2 - climb.cost * 3 + inLine * 8 };
}

/** The document with rooms, stairs and furniture on its bare top floor, or as it was (`filled: false`) if none fit. */
export function fillTopFloor(document: PlanDocument, idPrefix: string, want: { bedrooms?: number; fromHall?: boolean } = {}): FilledFloor {
  const top = document.levels[document.levels.length - 1];
  const none: FilledFloor = { document, levelId: top.id, filled: false, rooms: [], displaced: NOTHING_DISPLACED };
  const env = analyzeEnvelope(top);
  if (document.levels.length < 2 || !env.ok) return none;
  const lower = document.levels.slice(0, -1).flatMap((l) => Object.values(l.rooms));
  const rearSide = (top.rearWallId && env.info.sideOfWall[top.rearWallId]) || "north";
  const options = {
    doorWidth: DOOR_PRESET.width,
    rearSide,
    externalThickness: env.info.externalThickness,
    hasMaster: lower.some((r) => r.type === "primary_bedroom"),
    bedrooms: lower.filter((r) => r.type === "primary_bedroom" || r.type === "bedroom").length,
    ...(want.bedrooms ? { wanted: want.bedrooms } : {}),
  };
  const climbs = climbsTo(document, idPrefix).filter((c) => !want.fromHall || startsInHall(document, c));
  let pairs: Array<{ climb: Climb; plan: LayoutPlan; cost: number }> = [];
  /** What a landing much bigger than it need be costs. */
  const wasted = (plan: LayoutPlan) => Math.max(0, landingArea(plan) - Math.max(LANDING, env.info.grossArea * (env.info.axisRing.length > 4 ? 0.2 : 0.14))) * 0.5;
  const wasteful = () => !pairs.length || landingArea(pairs[0].plan) > Math.max(BIG_LANDING, env.info.grossArea * 0.22);
  // A house with walls at an angle is laid out on right-angled stand-ins; the walls are drawn to the real outline.
  const rings = steppedRings(env.info.axisRing).slice(-2);
  const search = (cut: boolean, among: readonly Climb[] = climbs) => {
    for (const [i, climb] of among.entries()) {
      if (i >= ENOUGH && pairs.length >= PAIRS && !wasteful()) break;
      // Only layouts that beat the ones already found.
      const limit = pairs.length < PAIRS ? Infinity : pairs[pairs.length - 1].cost - climb.cost;
      pairs.push(...rings.flatMap((ring) => planLanding(ring, climb.plan, options, limit, cut)).map((plan) => ({ climb, plan, cost: climb.cost + plan.score + wasted(plan) })));
      pairs = pairs.sort((a, b) => a.cost - b.cost).slice(0, PAIRS);
    }
  };
  search(false);
  // A much better place for the stairs that had no layout above is worth dividing the floor beside them.
  const better = climbs.filter((c) => c.cost < (pairs[0]?.climb.cost ?? Infinity) - BETTER).slice(0, TRIES);
  if (pairs.length && better.length) search(true, better);
  // A long, shallow house can leave nothing but a huge landing round the stairs: then try running it on along the house instead.
  if (wasteful()) search(true);
  let best: (Built & { climb: Climb }) | null = null;
  let builds = 0;
  for (const [i, { climb, plan }] of pairs.entries()) {
    if (builds >= BUILDS) break;
    const built = build(climb.altered?.document ?? document, climb, plan, wasted(plan), `${idPrefix}-${i}`);
    if (!built) continue;
    builds++;
    if (!best || built.hard < best.hard || (built.hard === best.hard && built.score > best.score)) best = { ...built, climb };
  }
  if (!best) return none;
  const made = makeWayBelow(document, best.document, best.climb, idPrefix);
  let next = made.document;
  const furnish = furnishPlanCommand(next, `${idPrefix}-f`, false, top.id);
  const furnished = furnish && applyCommand(next, furnish);
  if (furnished && furnished.ok) next = furnished.document;
  const rooms = Object.values(next.levels[next.levels.length - 1].rooms).filter((r) => r.type !== "hall").map((r) => r.name);
  return { ...made, document: next, levelId: top.id, filled: true, rooms };
}

/** Whether stairs go up from a hall. */
export const startsInHall = (doc: PlanDocument, climb: Climb): boolean => !!climb.roomId && doc.levels[doc.levels.length - 2].rooms[climb.roomId]?.type === "hall";

/** Moves the furniture below out of the way of new stairs already in `built`, and says what changed there from `before`. */
export function makeWayBelow(before: PlanDocument, built: PlanDocument, climb: Climb, idPrefix: string): Pick<FilledFloor, "document" | "displaced" | "stairsIn" | "spaceFrom" | "doorsMoved"> {
  if (!climb.roomId) return { document: built, displaced: NOTHING_DISPLACED };
  const was = before.levels[before.levels.length - 2];
  const below = built.levels[built.levels.length - 2];
  const way = wayFor(before, { plan: climb.plan, roomId: climb.roomId, altered: climb.altered }, `${idPrefix}-m`);
  const cleared = way.remove.length ? applyCommand(built, makeWayCommand(below.id, way)) : null;
  const giver = climb.altered?.giver;
  const doorsMoved = climb.altered ? rehung(was, below) : [];
  return {
    document: cleared?.ok ? cleared.document : built,
    displaced: cleared?.ok ? { moved: way.moved, smaller: way.smaller, removed: way.removed } : NOTHING_DISPLACED,
    stairsIn: below.rooms[climb.roomId]?.name,
    ...(giver ? { spaceFrom: { name: was.rooms[giver].name, area: below.rooms[giver] ? (roomRegion(below, giver)?.clearArea ?? 0) : 0 } } : {}),
    ...(doorsMoved.length ? { doorsMoved } : {}),
  };
}

/** Whether a floor has nothing inside yet: one room, no inside walls. */
export const isBareFloor = (level: Level): boolean => Object.values(level.walls).every((w) => w.role === "external") && Object.keys(level.furniture).length === 0;

export type AddedFloor = ({ ok: true } & FilledFloor) | { ok: false; issues: PlanIssue[] };

/** A new top floor over the house, its windows in line with those below, filled with rooms and joined by stairs. */
export function addFilledFloor(document: PlanDocument, idPrefix: string, want: { name?: string; bedrooms?: number } = {}): AddedFloor {
  const added = applyCommand(document, { type: "addLevel", lineUp: true, ...(want.name ? { name: want.name } : {}), idPrefix: `${idPrefix}l` });
  if (!added.ok) return added;
  return { ok: true, ...fillTopFloor(added.document, idPrefix, want) };
}

/** The rooms that got a door in a new place, by name. */
function rehung(before: Level, after: Level): string[] {
  return Object.values(after.rooms).flatMap((room) => (!before.rooms[room.id] || room.type === "hall" ? [] : roomConnections(after, room.id).some((c) => c.kind === "door" && !before.openings[c.openingId]) ? [room.name] : []));
}

/** Where new stairs go up from, and what changed below to make a place for them. */
export function stairsText({ stairsIn, spaceFrom, doorsMoved }: Pick<FilledFloor, "stairsIn" | "spaceFrom" | "doorsMoved">): string {
  if (!stairsIn) return "The stairs carry on up to it.";
  const space = !spaceFrom ? "" : spaceFrom.area ? `, in space taken from ${spaceFrom.name}, which is now ${spaceFrom.area.toFixed(1)} m²` : `, in the place of ${spaceFrom.name}, which is gone`;
  const doors = doorsMoved?.length ? ` The ${doorsMoved.length > 1 ? "doors" : "door"} to ${roomList(doorsMoved)} ${doorsMoved.length > 1 ? "were" : "was"} moved.` : "";
  return `The stairs go up from ${stairsIn}${space}.${doors}`;
}

/** What a filled floor holds, and what changed below for the stairs: "Bedroom 2, Bathroom and Study. The stairs go up from Hall, in space taken from Living room, which is now 19.6 m². To make way for them, the armchair was moved." */
export const filledText = (floor: Pick<FilledFloor, "rooms" | "stairsIn" | "spaceFrom" | "doorsMoved" | "displaced">): string =>
  [`${roomList(floor.rooms)}.`, stairsText(floor), displacedText(floor.displaced)].filter(Boolean).join(" ");

/** "Bedroom 2, Bathroom and Study". */
export const roomList = (names: readonly string[]): string => (names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);
