import { applyCommand } from "../commands/apply";
import { furnishPlan } from "../furniture/furnish";
import { analyzeEnvelope, type EnvelopeInfo } from "../geometry/envelope";
import { describeOutline } from "../geometry/outlineDescription";
import { outlineEdges, type EnvelopeSide } from "../geometry/outline";
import { outsideReach } from "../geometry/partition";
import { polygonArea, type Ring } from "../geometry/polygons";
import { steppedRing, steppedRings } from "../geometry/stepped";
import { DOOR_PRESET } from "../plan/defaults";
import type { PlanDocument, RoomType } from "../plan/types";
import { roomRegion } from "./analysis";
import { build, climbsTo, makeWayBelow, roomList, startsInHall } from "./fillFloor";
import { assessHouseSense } from "./houseSense";
import { emitLayout } from "./layoutEmitter";
import type { PlanCandidate, PlanningRequest, PlanningResult } from "./planner";
import { programFromBrief, storeyPrograms, type Program, type Relaxation, type SpaceSpec } from "./program";
import { ENSUITE_TARGET, ROOM_KINDS, ROOM_RULES, type RoomKind } from "./roomRules";
import { chargeFurniture, pickIdeas, repeats } from "./select/pick";
import { bySense, hardCount } from "./sense";
import { planWings, WING_ARRANGEMENTS, type LabeledRoom, type LayoutPlan, type WingLayoutOptions } from "./wingLayout";
import { shellFrom } from "./wingPlanner";
import { hallWidthFor } from "./zoning";
import { planZoneColumns, planZones } from "./zonePlanner";

/**
 * Rooms for a house someone drew, whatever its shape and size: walls at any
 * angle, far too small for the rooms asked for, or far too big. The other
 * planners size a house to its rooms, or refuse; this one sizes the rooms to
 * the house, so drawing an outline and choosing rooms always ends in a home.
 *
 * Every room takes its share of the floor there is. In a house too big even
 * for generous rooms, rooms nobody asked for fill the rest; in one too small,
 * the rooms that matter least go, one at a time. The notes say which.
 *
 * A house with walls at an angle is planned on a right-angled stand-in
 * (`steppedRing`) and the walls are drawn to the real outline.
 */

/** Rough share of the outline's floor left for rooms after halls and walls. */
const ROOMS_SHARE = 0.8;
/** Rooms may shrink to this share of their usual size before one has to go. */
const TIGHT = 0.8;
/** How far each kind of room may grow before the house needs more rooms instead. */
const GROW: Partial<Record<RoomType, number>> = { living: 2.6, kitchen_dining: 2.4, kitchen: 2.2, dining: 2.2, primary_bedroom: 2.4, bedroom: 2, office: 2.1, utility: 2.2, bathroom: 1.8, wc: 1.6, garage: 1.7, storage: 2 };
/** Layouts built and judged at each step, and furnished ones kept. */
const BUILDS = 8;
const SIDES: readonly EnvelopeSide[] = ["north", "south", "east", "west"];

const wanted = (s: SpaceSpec) => s.target + (s.ensuite ? ENSUITE_TARGET : 0);
const total = (spaces: readonly SpaceSpec[]) => spaces.reduce((sum, s) => sum + wanted(s), 0);

/** Rooms worth having in a house with space for them, most useful first. */
const SPARE: ReadonlyArray<{ kind: RoomKind; name: string; unless?: RoomType }> = [
  { kind: "utility", name: "Utility", unless: "utility" },
  { kind: "office", name: "Study", unless: "office" },
  { kind: "snug", name: "Snug" },
  { kind: "dining", name: "Dining Room", unless: "dining" },
  { kind: "living", name: "Family Room" },
  { kind: "double", name: "Guest Bedroom" },
  { kind: "office", name: "Library" },
  { kind: "living", name: "Games Room" },
  { kind: "office", name: "Studio" },
  { kind: "living", name: "Garden Room" },
  { kind: "double", name: "Guest Bedroom 2" },
];

/** And upstairs. */
const SPARE_UP: typeof SPARE = [
  { kind: "office", name: "Study", unless: "office" },
  { kind: "double", name: "Guest Bedroom" },
  { kind: "snug", name: "Sitting Room" },
  { kind: "extra_bathroom", name: "Guest Bathroom" },
  { kind: "office", name: "Reading Room" },
  { kind: "double", name: "Guest Bedroom 2" },
  { kind: "living", name: "Playroom" },
  { kind: "office", name: "Studio" },
];

function spareRooms(program: Program, up: boolean, taken: readonly string[]): SpaceSpec[] {
  const used = new Set([...program.spaces.map((s) => s.name), ...taken].map((n) => n.toLowerCase()));
  return (up ? SPARE_UP : SPARE).filter((s) => !used.has(s.name.toLowerCase()) && !program.spaces.some((x) => x.type === s.unless)).map((s, i) => {
    const { type, target, minSlot } = ROOM_KINDS[s.kind];
    return { key: `x${i + 1}`, type, name: s.name, target, minWidth: minSlot, zone: ROOM_RULES[type].zone, window: ROOM_RULES[type].window, ensuite: false };
  });
}

/** The rooms sized to share out `floor` m² between them; `spares` rooms were added from the list where even generous rooms leave some over. */
function sized(program: Program, floor: number, up: boolean, mostAdded = Infinity, taken: readonly string[] = []): { program: Program; spare: SpaceSpec[]; tight: boolean } {
  const spare = spareRooms(program, up, taken);
  const spaces = [...program.spaces];
  const most = (s: SpaceSpec) => s.target * (GROW[s.type] ?? 2) + (s.ensuite ? ENSUITE_TARGET : 0);
  while (spare.length && spaces.length - program.spaces.length < mostAdded && spaces.reduce((sum, s) => sum + most(s), 0) < floor) spaces.push(spare.shift()!);
  const scale = floor / Math.max(total(spaces), 1);
  if (scale <= 1) return { program: { ...program, spaces: spaces.map((s) => ({ ...s, target: s.target * Math.max(scale, 0.6) })) }, spare, tight: scale < TIGHT };
  // Everything grows together until each reaches its most; what's left goes on growing.
  const grown = new Map<SpaceSpec, number>();
  let free = [...spaces];
  let left = floor - spaces.reduce((sum, s) => sum + (s.ensuite ? ENSUITE_TARGET : 0), 0);
  for (;;) {
    const k = left / free.reduce((sum, s) => sum + s.target, 0);
    const full = free.filter((s) => (GROW[s.type] ?? 2) < k);
    if (!full.length || full.length === free.length) {
      for (const s of free) grown.set(s, s.target * k);
      break;
    }
    for (const s of full) {
      grown.set(s, s.target * (GROW[s.type] ?? 2));
      left -= grown.get(s)!;
    }
    free = free.filter((s) => !full.includes(s));
  }
  return { program: { ...program, spaces: spaces.map((s) => ({ ...s, target: Math.round(grown.get(s)! * 10) / 10 })) }, spare, tight: false };
}

/** The room to give up first when they don't all fit; null when only the essentials are left. */
function leastNeeded(spaces: readonly SpaceSpec[]): SpaceSpec | null {
  const of = (...types: RoomType[]) => spaces.filter((s) => types.includes(s.type));
  const last = (list: SpaceSpec[], keep = 0) => (list.length > keep ? list[list.length - 1] : null);
  const ESSENTIAL: ReadonlySet<RoomType> = new Set(["living", "kitchen", "kitchen_dining", "dining", "primary_bedroom", "bedroom", "bathroom", "wc", "office", "utility", "garage"]);
  const beds = of("bedroom", "primary_bedroom");
  const eats = of("kitchen", "kitchen_dining").length > 0;
  return (
    last(of("storage")) ??
    last(spaces.filter((s) => !ESSENTIAL.has(s.type))) ??
    last(of("office"), 1) ??
    last(of("wc"), 1) ??
    last(of("living"), 1) ??
    last(of("bathroom").length ? of("wc") : []) ??
    last(of("office")) ??
    last(of("dining")) ??
    last(of("bathroom"), Math.max(1, Math.ceil(beds.length / 3))) ??
    last(of("utility")) ??
    last(of("garage")) ??
    last(of("bedroom"), of("primary_bedroom").length ? 0 : 1) ??
    last(of("bathroom"), 1) ??
    (eats && of("kitchen_dining").length ? last(of("living")) : null)
  );
}

type Judged = PlanCandidate & { sense: ReturnType<typeof assessHouseSense>; lost?: number; lostRooms?: readonly SpaceSpec[] };

interface Options {
  hallWidth: number;
  doorWidth: number;
  naturalLight: boolean;
}

/** Layouts of these rooms on a right-angled outline, best first. */
function plansFor(env: EnvelopeInfo, ring: Ring, program: Program, spare: readonly SpaceSpec[], request: PlanningRequest, opts: Options, floor: Pick<NonNullable<WingLayoutOptions["loose"]>, "stairs" | "only"> = {}): LayoutPlan[] {
  const prefs = program.preferences;
  const level = request.source.levels[0];
  const rearSide = (level.rearWallId && env.sideOfWall[level.rearWallId]) || "north";
  const wings = planWings(ring, program, { ...opts, rearSide, arrangements: WING_ARRANGEMENTS.map((a) => a.id).filter((a) => !(prefs.has("kitchen_faces_garden") && a === "quiet-garden")), loose: { spare, ...floor } }).plans;
  const zoneOpts = { hallWidth: opts.hallWidth, doorWidth: opts.doorWidth, rearSide, kitchenGarden: prefs.has("kitchen_faces_garden"), primaryPrivate: prefs.has("primary_bedroom_private"), utilityNearKitchen: prefs.has("utility_near_kitchen") };
  const xs = ring.map((p) => p.x);
  const ys = ring.map((p) => p.y);
  const zones = floor.stairs || program.spaces.length > 9 ? [] : ring.length === 4 ? planZones({ minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) }, program, zoneOpts).plans : planZoneColumns(ring, program, zoneOpts).plans;
  // The best of each idea in turn, so the few that are built differ.
  const lists = new Map<string, LayoutPlan[]>();
  for (const p of wings) lists.set(p.arrangement, [...(lists.get(p.arrangement) ?? []), p]);
  if (zones.length) lists.set("zones", zones);
  const out: LayoutPlan[] = [];
  for (let i = 0; i < Math.max(0, ...[...lists.values()].map((l) => l.length)); i++) for (const l of lists.values()) if (l[i]) out.push(l[i]);
  return out.map((p) => towardLight(p, ring));
}

/** Whether a slanting wall, or too many rooms, left one of them too small to use. */
const cramped = (doc: PlanDocument, floor = 0): boolean => Object.values(doc.levels[floor].rooms).some((r) => (roomRegion(doc.levels[floor], r.id)?.clearArea ?? 0) < ROOM_RULES[r.type].minArea * 0.6);

/** Rooms that do without daylight, for the middle of a very deep house. */
const INNER = ["Cinema Room", "Gym", "Dressing Room", "Wine Store", "Music Room", "Workshop"] as const;

/**
 * Rooms people live in moved to the outside walls: one planned in the middle
 * of a deep house changes places with a room there only to fill it. What's
 * left in the middle is a room that doesn't mind the dark.
 */
function towardLight(plan: LayoutPlan, ring: Ring): LayoutPlan {
  const edges = outlineEdges(ring);
  const dark = (r: LabeledRoom) => !r.rects.some((q) => SIDES.some((side) => outsideReach(q, side, edges) >= 1.2));
  const size = (r: LabeledRoom) => r.rects.reduce((sum, q) => sum + (q.maxX - q.minX) * (q.maxY - q.minY), 0);
  if (!plan.rooms.some((r) => r.kind === "room" && ROOM_RULES[r.type].habitable && dark(r))) return plan;
  const rooms = [...plan.rooms];
  const isSpare = (r: LabeledRoom) => /^x\d+$/.test(r.key);
  const tied = (r: LabeledRoom) => !!r.via || rooms.some((o) => o.of === r.key || o.via === r.key);
  rooms.forEach((r, i) => {
    if (r.kind !== "room" || isSpare(r) || !ROOM_RULES[r.type].habitable || !dark(r) || tied(r)) return;
    const j = rooms.map((_, k) => k).filter((k) => isSpare(rooms[k]) && !dark(rooms[k]) && !tied(rooms[k])).sort((a, b) => Math.abs(size(rooms[a]) - size(r)) - Math.abs(size(rooms[b]) - size(r)))[0];
    if (j === undefined) return;
    [rooms[i], rooms[j]] = [{ ...rooms[j], rects: r.rects }, { ...r, rects: rooms[j].rects }];
  });
  const names = INNER.filter((n) => !rooms.some((r) => r.name === n));
  return { ...plan, rooms: rooms.map((r) => (isSpare(r) && ROOM_RULES[r.type].habitable && dark(r) && names.length ? { ...r, name: names.splice(0, 1)[0], type: "other" as const, window: "none" as const, gardenDoor: undefined } : r)) };
}

/** Living spaces a front door may open into. */
const WAY_IN: ReadonlySet<RoomType> = new Set(["living", "kitchen_dining", "dining"]);

/** A plan built, its front door opening into a living space on the street where the hall doesn't reach it. */
function emitWithWayIn(shell: PlanDocument, plan: LayoutPlan, opts: Options & { prefix: string }): { document: PlanDocument; notes: string[] } | null {
  const built = emitLayout(shell, plan, opts);
  const faulty = (doc: PlanDocument) => assessHouseSense(doc).findings.some((f) => f.rule === "front_door");
  if (plan.entrance || (built.ok && !faulty(built.document))) return built.ok ? built : null;
  for (const room of plan.rooms.filter((r) => r.kind === "room" && WAY_IN.has(r.type) && !r.via).sort((a, b) => (b.target ?? 0) - (a.target ?? 0))) {
    const other = emitLayout(shell, { ...plan, entrance: room.key, rooms: plan.rooms.map((r) => (r === room ? { ...r, links: [...(r.links ?? []), "hall"] } : r)) }, opts);
    if (other.ok && !faulty(other.document) && !assessHouseSense(other.document).findings.some((f) => f.rule === "reachable")) return { document: other.document, notes: [...other.notes, `The front door opens into the ${room.name.toLowerCase()}, which is on the street side.`] };
  }
  return built.ok ? built : null;
}

/**
 * The master bedroom is the biggest one: slanting a wall can take more from
 * it than from the others. It keeps its place when an ensuite is built onto it.
 */
function biggestIsMaster(doc: PlanDocument): PlanDocument {
  const level = doc.levels[0];
  const rooms = Object.values(level.rooms);
  const master = rooms.find((r) => r.type === "primary_bedroom");
  if (!master || rooms.some((r) => /ensuite/i.test(r.name))) return doc;
  const size = (id: string) => roomRegion(level, id)?.clearArea ?? 0;
  const [biggest] = rooms.filter((r) => r.type === "bedroom").sort((a, b) => size(b.id) - size(a.id));
  if (!biggest || size(biggest.id) < size(master.id) * 1.1) return doc;
  const swapped = { [master.id]: { ...biggest, id: master.id, seed: master.seed }, [biggest.id]: { ...master, id: biggest.id, seed: biggest.seed } };
  return { ...doc, levels: [{ ...level, rooms: { ...level.rooms, ...swapped } }, ...doc.levels.slice(1)] };
}

const listOf = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0]);
const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** One floor's rooms inside the source's outline, in several layouts where the shape allows. */
function fillFloorOf(request: PlanningRequest, programs: readonly Program[], prefix: string, upstairs: boolean): Judged[] {
  const intent = request.intent as Extract<PlanningRequest["intent"], { action: "generate_layouts" }>;
  const env = analyzeEnvelope(request.source.levels[0]);
  if (!env.ok) return [];
  const rings = steppedRings(env.info.axisRing);
  const prefs = new Set(intent.brief.preferences);
  const opts: Options = { hallWidth: hallWidthFor(prefs), doorWidth: prefs.has("accessible_layout") ? 1 : DOOR_PRESET.width, naturalLight: prefs.has("maximize_natural_light") };
  const inside = polygonArea({ outer: env.info.insideRing, holes: [] });
  const excluded = new Set(intent.exclude ?? []);

  // The rooms as asked, then with living spaces joined up, then with fewer of them.
  const steps: Array<{ program: Program; dropped: SpaceSpec[] }> = programs.map((program) => ({ program, dropped: [] }));
  for (let last = steps[steps.length - 1]; ; last = steps[steps.length - 1]) {
    const gone = leastNeeded(last.program.spaces);
    if (!gone || last.program.spaces.length < 2) break;
    steps.push({ program: { ...last.program, spaces: last.program.spaces.filter((s) => s !== gone) }, dropped: [...last.dropped, gone] });
  }
  const found: Judged[] = [];
  let sound = 0;
  // Just one, for the live preview: the first few will do.
  const builds = intent.count > 1 ? BUILDS : 3;
  for (const [si, step] of steps.entries()) {
    let { program, spare, tight } = sized(step.program, inside * ROOMS_SHARE, false);
    if (tight && si < steps.length - 1) continue;
    let built = 0;
    let tried = 0;
    const offer = () => rings.map((ring, i) => plansFor(env.info, ring, program, spare, request, opts, { stairs: upstairs }).map((p) => (i ? { ...p, id: p.id.replace(".p", `.p${i}`) } : p)));
    let offered = offer();
    // Rooms nobody asked for never crowd out one that was: fewer of them, and bigger rooms, where they don't all find a place.
    for (const most of [5, 2, 0]) {
      if (offered.some((l) => l.length) || program.spaces.length - step.program.spaces.length <= most) continue;
      ({ program, spare, tight } = sized(step.program, inside * ROOMS_SHARE, false, most));
      offered = offer();
    }
    const queue = Array.from({ length: Math.max(0, ...offered.map((l) => l.length)) }, (_, i) => offered.flatMap((l) => (l[i] ? [l[i]] : []))).flat();
    for (const plan of queue) {
      if (built >= builds + 2 * (rings.length - 1) || tried >= builds * 4) break;
      if (excluded.has(plan.id)) continue;
      tried++;
      const id = `${prefix}${si}x${tried}`;
      const shell = shellFrom(request.source, env.info, id);
      const emitted = shell && emitWithWayIn(shell, plan, { ...opts, prefix: id });
      if (!emitted || cramped(emitted.document)) continue;
      emitted.document = biggestIsMaster(emitted.document);
      if (repeats(emitted.document, found.map((c) => c.document))) continue;
      built++;
      const asked = new Set(step.program.spaces.map((s) => s.name));
      const extra = plan.rooms.filter((r) => r.kind === "room" && !asked.has(r.name)).map((r) => r.name);
      const notes = [
        ...step.program.notes,
        ...(step.dropped.length ? [`There wasn't space for ${listOf(step.dropped.map((s) => s.name).reverse())} in this outline.`] : []),
        ...(extra.length ? [`Your outline has space to spare, so ${listOf(extra)} ${extra.length > 1 ? "were" : "was"} added to fill it.`] : []),
        ...plan.notes,
        ...emitted.notes,
      ];
      const summary = WING_ARRANGEMENTS.find((a) => a.id === plan.arrangement)?.summary ?? "Living spaces open onto each other on one side; the bedrooms are off a short hall on the other.";
      found.push({ document: emitted.document, summary: `${sentence(describeOutline(env.info).words)} house. ${summary}`, notes, seed: found.length, arrangement: plan.id, sense: assessHouseSense(emitted.document), lost: step.dropped.length });
      if (!hardCount(found[found.length - 1].sense.findings)) sound++;
    }
    if (sound >= Math.min(3, intent.count)) break;
    // A small fault is better than losing room after room to be rid of it. Upstairs decides the rest.
    if (found.length && (sound || upstairs || si >= found[0].lost! + programs.length)) break;
  }
  return found.sort((a, b) => a.lost! - b.lost! || bySense(a.sense, b.sense)).filter((c, _, all) => c.lost! <= all[0].lost! + 1);
}

/** The house as one room, when it's too small to divide. */
function oneRoom(request: PlanningRequest): PlanCandidate[] {
  const env = analyzeEnvelope(request.source.levels[0]);
  const ring = env.ok && steppedRing(env.info.axisRing);
  if (!env.ok || !ring) return [];
  const shell = shellFrom(request.source, env.info, `${request.idPrefix}-one`);
  if (!shell) return [];
  // With a shower room in a back corner where there's space for one.
  const box = env.info.axisRect;
  const corner = polygonArea({ outer: env.info.insideRing, holes: [] }) > 12 && ring.length === 4 ? { minX: box.minX, maxX: box.minX + 2.2, minY: box.maxY - 1.9, maxY: box.maxY } : null;
  const plan: LayoutPlan = { id: "wings-garden-living.p9.c0", arrangement: "garden-living", entrance: "all", rooms: [{ key: "all", kind: "room", name: "Studio", type: "living", window: "large", rects: corner ? [{ ...box, minX: corner.maxX }, { ...box, maxX: corner.maxX, maxY: corner.minY }] : [box], gardenDoor: true }, ...(corner ? [{ key: "bath", kind: "room" as const, name: "Bathroom", type: "bathroom" as const, target: 4, window: "small" as const, rects: [corner], via: "all" }] : [])], fringe: [], notes: [], score: 0 };
  const built = emitLayout(shell, plan, { prefix: `${request.idPrefix}-one`, hallWidth: 1.1, doorWidth: DOOR_PRESET.width, naturalLight: true });
  return built.ok ? [{ document: furnishPlan(built.document, `${request.idPrefix}-one`), summary: "One open room.", notes: ["This outline is only big enough for one room. Draw it bigger to fit the others."], seed: 0, arrangement: plan.id }] : [];
}

const isBedroom = (s: SpaceSpec) => s.type === "bedroom" || s.type === "primary_bedroom";

/** Most places for the stairs tried in one house, and layouts upstairs for each. */
const CLIMBS = 5;
const UPPER_PLANS = 3;
/** Most two-storey houses built for one request: each is two floors planned, built and judged. */
const HOUSES = 3;

/**
 * The floor over a ground floor from `fillFloorOf`: the same wings and halls
 * as below, so the landing stands over the hall and the stairs rise from one
 * to the other. Null when no staircase fits in the hall.
 */
function withFloorAbove(request: PlanningRequest, ground: Judged, upper: Program, prefix: string): Judged | null {
  const cut = /\.p(\d*)(\d)\.c(\d+)$/.exec(ground.arrangement ?? "");
  const added = applyCommand(ground.document, { type: "addLevel", lineUp: true, idPrefix: `${prefix}l` });
  const env = analyzeEnvelope(request.source.levels[0]);
  if (!cut || !added.ok || !env.ok) return null;
  const ring = steppedRings(env.info.axisRing)[Number(cut[1] || 0)];
  const only = { partition: Number(cut[2]), combo: Number(cut[3]) };
  const climbs = climbsTo(added.document, prefix).filter((c) => !c.altered && startsInHall(added.document, c)).slice(0, CLIMBS);
  if (!climbs.length) return null;
  const inside = polygonArea({ outer: env.info.insideRing, holes: [] });
  const prefs = upper.preferences;
  const opts: Options = { hallWidth: hallWidthFor(prefs), doorWidth: prefs.has("accessible_layout") ? 1 : DOOR_PRESET.width, naturalLight: false };
  const downstairs = Object.values(ground.document.levels[0].rooms).map((r) => r.name);
  const dropped: SpaceSpec[] = [];
  for (let spaces = upper.spaces; spaces.length; ) {
    for (const most of [Infinity, 2, 0]) {
      const { program, spare, tight } = sized({ ...upper, spaces }, inside * (ROOMS_SHARE - 0.02), true, most, downstairs);
      if (tight) break;
      const plans = plansFor(env.info, ring, program, spare, request, opts, { stairs: true, only });
      let best: Judged | null = null;
      for (const [i, climb] of climbs.entries()) {
        for (const [k, plan] of plans.slice(0, UPPER_PLANS).entries()) {
          const built = build(added.document, climb, plan, 0, `${prefix}${dropped.length}-${i}${k}`, true);
          if (!built || cramped(built.document, 1)) continue;
          const made = makeWayBelow(added.document, built.document, climb, `${prefix}w`);
          const names = plan.rooms.filter((r) => r.kind === "room").map((r) => r.name);
          const extra = names.filter((n) => !spaces.some((s) => s.name === n));
          const sense = assessHouseSense(made.document);
          if (best && bySense(best.sense, sense) <= 0) continue;
          best = {
            ...ground,
            document: made.document,
            summary: `${ground.summary.split(". ")[0]}, on two floors. Living spaces downstairs, with ${roomList(Object.values(made.document.levels[1].rooms).filter((r) => r.type !== "hall").map((r) => r.name))} upstairs.`,
            notes: [
              ...ground.notes,
              ...(dropped.length ? [`There wasn't space upstairs for ${listOf(dropped.map((s) => s.name).reverse())}.`] : []),
              ...(extra.length ? [`Upstairs has space to spare, so ${extra.length > 1 ? `${extra.length} rooms were` : "a room was"} added there.`] : []),
            ],
            sense,
            lostRooms: [...dropped],
            lost: (ground.lost ?? 0) + dropped.length,
          };
        }
        // The first place for the stairs with a sound layout over it is the best one.
        if (best && !hardCount(best.sense.findings)) return best;
      }
      if (best) return best;
      if (program.spaces.length === spaces.length) break;
    }
    const gone = leastNeeded(spaces);
    if (!gone) return null;
    dropped.push(gone);
    spaces = spaces.filter((s) => s !== gone);
  }
  return null;
}

/** Houses of two floors: living spaces downstairs, bedrooms over them, and downstairs too where they don't all fit above. */
function withUpstairs(request: PlanningRequest, brief: Extract<PlanningRequest["intent"], { action: "generate_layouts" }>["brief"], count: number): Judged[] {
  const relaxed = ([0, 1, 2] as Relaxation[]).map((r) => storeyPrograms(brief, r, { wings: true }));
  if (!relaxed[0].upper.spaces.some(isBedroom)) return [];
  let down: SpaceSpec[] = [];
  let found: Judged[] = [];
  for (const attempt of [0, 1]) {
    const grounds = fillFloorOf(
      request,
      relaxed.map((p) => ({ ...p.ground, spaces: [...p.ground.spaces, ...down], notes: p.notes })),
      `${request.idPrefix}-g${attempt}`,
      true,
    );
    const upper = { ...relaxed[0].upper, spaces: relaxed[0].upper.spaces.filter((s) => !down.includes(s)) };
    const houses: Judged[] = [];
    for (const [i, g] of grounds.entries()) {
      if (houses.length >= Math.min(count, HOUSES)) break;
      const house = withFloorAbove(request, g, upper, `${request.idPrefix}-u${attempt}${i}`);
      if (house) houses.push(house);
    }
    const lost = (list: Judged[]) => Math.min(...list.map((h) => h.lost ?? 0));
    if (houses.length && (!found.length || lost(houses) < lost(found))) found = houses;
    const beds = found[0]?.lostRooms?.filter(isBedroom) ?? [];
    if (!beds.length) break;
    // The bedrooms that didn't fit upstairs, with a bathroom for them if one was lost too.
    down = [...beds, ...(found[0].lostRooms ?? []).filter((s) => s.type === "bathroom").slice(0, 1)];
  }
  return found.sort((a, b) => a.lost! - b.lost! || bySense(a.sense, b.sense));
}

/** Layouts for the drawn house in the request, with rooms sized, added or left out to suit it. Only a broken outline gets none. */
export function planDrawnShape(request: PlanningRequest): PlanningResult {
  const intent = request.intent as Extract<PlanningRequest["intent"], { action: "generate_layouts" }>;
  const env = analyzeEnvelope(request.source.levels[0]);
  if (!env.ok) return { candidates: [], issues: [{ code: "invalid-source", message: env.message }] };
  const source: PlanDocument = { ...request.source, levels: [request.source.levels[0]] };
  const ground = { ...request, source };
  let found: Judged[] = [];
  const notes: string[] = [];
  if (intent.brief.storeys === 2) {
    found = withUpstairs(ground, intent.brief, intent.count);
    if (!found.length) notes.push("Stairs and a second floor don't fit this outline, so everything is on one floor.");
  }
  if (!found.length) {
    const programs = ([0, 1, 2] as Relaxation[]).map((r) => programFromBrief({ ...intent.brief, targetArea: undefined }, r));
    // Relaxing changes nothing when there's nothing to join up.
    found = fillFloorOf(ground, programs.filter((p, i) => !i || p.spaces.length !== programs[i - 1].spaces.length), `${request.idPrefix}-d`, false);
  }
  if (intent.brief.additionalInstructions.trim() && !request.instructionsRead) notes.push("Additional instructions are saved with the brief, but no AI read them, and this planner doesn't read free text.");
  if (!found.length) {
    const one = oneRoom(ground);
    if (one.length && !(intent.exclude ?? []).length) return { candidates: one, issues: [] };
    return { candidates: [], issues: [{ code: "does-not-fit", message: "There are no more distinct layouts for this outline. Change the rooms or the outline to explore other options.", tooSmall: true }] };
  }
  const picked = pickIdeas(intent.count > 1 ? chargeFurniture(found) : found, intent.count);
  return {
    candidates: picked.map((c, seed) => {
      const { sense, lost, lostRooms, ...rest } = c;
      void [sense, lost, lostRooms];
      return { ...rest, document: furnishPlan(c.document, `${request.idPrefix}-f${seed}`), notes: [...c.notes, ...notes], seed };
    }),
    issues: [],
  };
}
