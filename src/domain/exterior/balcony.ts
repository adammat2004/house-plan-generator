import { applyCommand, type ElementChanges, type PlanCommand } from "../commands";
import { roomAtPoint } from "../design/analysis";
import { deriveLevelGeometry, openingHostIntervals } from "../geometry/derive";
import { roundToPrecision } from "../geometry/numeric";
import type { Balcony, Id, Level, NewElement, Opening, PlanDocument, Point2, RoomType } from "../plan/types";
import { ELEMENT_LIMITS, GLAZED_DOOR } from "./catalog";

/**
 * Where a balcony goes, and the way out onto it. A new one stands against
 * one room, a bedroom before a landing and never a bathroom unless asked.
 * Where no door already opens onto its stretch of wall it's given glass
 * doors, in place of a window where there's one. The balcony remembers both,
 * so taking it away puts the wall back as it was.
 */

type NewBalcony = Extract<NewElement, { kind: "balcony" }>;

/** Door widths tried, the best first: a pair of glass doors, then a single one. */
const WIDTHS = [1.8, 1.5, 1.2, 0.9];
const DOOR_HEIGHT = 2.1;
/** Kept clear at each end of the balcony, for its balustrade. */
const END = 0.1;

const WET: ReadonlySet<RoomType> = new Set(["bathroom", "ensuite", "wc"]);
/** Rooms that aren't for going out onto a balcony from. */
const SERVICE: ReadonlySet<RoomType> = new Set(["utility", "storage", "garage"]);
/** How well a room suits a balcony: the lower the better. */
const suits = (type: RoomType | undefined) => (type === "primary_bedroom" ? 0 : type === "bedroom" ? 1 : type === "hall" ? 3 : type && SERVICE.has(type) ? 4 : type && WET.has(type) ? 5 : 2);
const LAST_RESORT = 4;

export interface BalconyPlan {
  commands: PlanCommand[];
  /** What was done about a door, to follow "Added a balcony"; empty when there was one already. */
  note: string;
  /** Whether it opens through a door that was there or a pair of glass ones, rather than a narrow one or none. */
  good: boolean;
}

/** The clear stretches of an outside wall between the walls that meet it, each with the room behind. */
function stretchesOf(level: Level, wallId: Id): Array<{ from: number; to: number; roomId: Id | null; type?: RoomType }> {
  const geometry = deriveLevelGeometry(level);
  const axis = geometry.axes.get(wallId);
  if (!axis) return [];
  const reach = axis.wall.thickness / 2 + 0.2;
  return openingHostIntervals(geometry, wallId).map(([from, to]) => {
    const s = (from + to) / 2;
    const roomId = roomAtPoint(level, { x: axis.start.x + axis.dir.x * s + axis.normal.x * reach, y: axis.start.y + axis.dir.y * s + axis.normal.y * reach });
    return { from, to, roomId, ...(roomId ? { type: level.rooms[roomId].type } : {}) };
  });
}

/** What the room is for behind a point along an outside wall. */
export const roomTypeBehind = (level: Level, wallId: Id, along: number): RoomType | undefined => stretchesOf(level, wallId).find((s) => along >= s.from && along <= s.to)?.type;

/** The commands that add a balcony and its door, or why it can't go there. `prefix` starts the new door's id. */
export function balconyCommands(document: PlanDocument, balcony: NewBalcony, prefix: Id): BalconyPlan | string {
  const alone = applyCommand(document, { type: "addElement", element: balcony });
  if (!alone.ok) return alone.issues[0]?.message ?? "A balcony doesn't fit there.";
  const level = document.levels.find((l) => l.walls[balcony.wallId])!;
  const wall = level.walls[balcony.wallId];
  const [from, to] = [balcony.offset + END, balcony.offset + balcony.width - END];
  const middle = (from + to) / 2;
  const on = Object.values(level.openings).filter((o) => o.wallId === wall.id);
  if (on.some((o) => o.kind === "door" && !o.garage && o.offset < to && o.offset + o.width > from)) return { commands: [{ type: "addElement", element: balcony }], note: "", good: true };

  const height = Math.min(DOOR_HEIGHT, roundToPrecision(wall.height - 0.05));
  /** The door `width` wide about `centre`, taking the place of a window it lies over. */
  const attempt = (centre: number, width: number, a: number, b: number): BalconyPlan | null => {
    const offset = roundToPrecision(Math.min(Math.max(centre - width / 2, a), b - width));
    const under = on.filter((o) => o.offset < offset + width && o.offset + o.width > offset);
    const window = under[0];
    if (under.length > 1 || (window && window.kind !== "window")) return null;
    // Opens out onto the balcony, so it takes no floor from the room.
    const door: Opening = { id: `${prefix}door`, kind: "door", wallId: wall.id, offset, width, height, hinge: "start", swingSide: "right" };
    let instead: NonNullable<Balcony["door"]>["instead"];
    if (window?.kind === "window") {
      const { wallId: _wall, ...rest } = window;
      void _wall;
      instead = { ...rest, offset: roundToPrecision(window.offset - offset) };
    }
    const commands: PlanCommand[] = [
      ...(window ? [{ type: "deleteOpening" as const, openingId: window.id }] : []),
      { type: "addOpening", opening: door },
      { type: "addElement", element: { ...balcony, door: { id: door.id, ...(instead ? { instead } : {}) } } },
    ];
    let current = document;
    for (const command of commands) {
      const result = applyCommand(current, command);
      if (!result.ok) return null;
      current = result.document;
    }
    const pair = width > GLAZED_DOOR;
    return { commands, note: `, with ${pair ? "glass doors" : "a glass door"} onto it${window ? " in place of a window" : ""}`, good: pair };
  };

  const behind = stretchesOf(level, wall.id)
    .map((s) => ({ ...s, from: Math.max(s.from, from), to: Math.min(s.to, to) }))
    .filter((s) => s.to - s.from >= WIDTHS[WIDTHS.length - 1] - 1e-6)
    .sort((a, b) => suits(a.type) - suits(b.type) || b.to - b.from - (a.to - a.from));
  const centreOf = (o: Opening) => o.offset + o.width / 2;
  for (const wet of [false, true])
    for (const width of WIDTHS)
      for (const s of behind) {
        if (!!(s.type && WET.has(s.type)) !== wet || width > s.to - s.from + 1e-6) continue;
        const windows = on.filter((o) => o.kind === "window" && centreOf(o) > s.from && centreOf(o) < s.to).map(centreOf).sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle));
        const steps = Array.from({ length: Math.floor((s.to - s.from) / 0.2) + 1 }, (_, i) => i * 0.2);
        const mid = (s.from + s.to) / 2;
        for (const centre of [...windows, ...steps.flatMap((d) => [mid + d, mid - d])]) {
          const made = attempt(centre, width, s.from, s.to);
          if (made) return wet && s.roomId ? { ...made, note: `${made.note}, out of the ${level.rooms[s.roomId].name.toLowerCase()}`, good: false } : made;
        }
      }
  return { commands: [{ type: "addElement", element: balcony }], note: ". It has no door onto it yet: there was no room for one", good: false };
}

/** The name of the room a balcony opens off, to say so; null for one nobody has given a use yet. */
export const nameBehind = (level: Level, roomId: Id | null): string | null => (roomId && level.rooms[roomId].type !== "unspecified" ? level.rooms[roomId].name.toLowerCase() : null);

export interface BalconyAsk {
  /** The walls it may go on, in groups, the ones liked best first. */
  walls: ReadonlyArray<readonly Id[]>;
  /** Only off this room. */
  roomId?: Id;
  /** Off a room of this kind before any other. */
  like?: RoomType;
  width?: number;
  depth?: number;
  balustrade?: Balcony["balustrade"];
}

/** A balcony put where it suits a floor best: against one room, wide enough for glass doors where there's a choice. Words when none fits. */
export function placeBalcony(document: PlanDocument, level: Level, ask: BalconyAsk, prefix: Id): (BalconyPlan & { balcony: NewBalcony; roomId: Id | null }) | string {
  const limits = ELEMENT_LIMITS.balcony;
  const axes = deriveLevelGeometry(level).axes;
  let why = "";
  let second: ReturnType<typeof placeBalcony> | null = null;
  for (const walls of ask.walls) {
    const spots = walls
      .flatMap((wallId) => stretchesOf(level, wallId).map((s) => ({ ...s, wallId })))
      .filter((s) => (ask.roomId ? s.roomId === ask.roomId : suits(s.type) < LAST_RESORT))
      .sort((a, b) => Number(b.type === ask.like) - Number(a.type === ask.like) || suits(a.type) - suits(b.type) || b.to - b.from - (a.to - a.from));
    for (const { wallId, from, to, roomId } of spots) {
      const length = axes.get(wallId)!.length;
      const width = roundToPrecision(ask.width ?? Math.min(limits.width.default, to - from));
      if (width < limits.width.min || width > length) continue;
      // One wider than the room runs on past it; any other keeps to its wall.
      const [lo, hi] = width > to - from ? [0, length] : [from, to];
      const middle = (from + to) / 2;
      const on = Object.values(level.openings).filter((o) => o.wallId === wallId && !(o.kind === "door" && o.garage) && o.offset >= from - 1e-6 && o.offset + o.width <= to + 1e-6);
      const doors = on.filter((o) => o.kind === "door");
      const centre = (doors.length ? doors : on).map((o) => o.offset + o.width / 2).sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle))[0] ?? middle;
      const taken = Object.values(level.elements ?? {}).filter((e) => e.wallId === wallId && e.kind === "balcony");
      for (let step = 0; step <= hi - lo; step += 0.2) {
        const offset = [centre + step, centre - step].map((c) => roundToPrecision(Math.min(Math.max(c - width / 2, lo), hi - width))).find((o) => taken.every((e) => o + width <= e.offset + 1e-6 || o >= e.offset + e.width - 1e-6));
        if (offset === undefined) continue;
        const balcony: NewBalcony = { kind: "balcony", wallId, offset, width, depth: ask.depth ?? limits.depth.default, ...(ask.balustrade ? { balustrade: ask.balustrade } : {}) };
        const made = balconyCommands(document, balcony, prefix);
        if (typeof made === "string") {
          why ||= made;
          break;
        }
        if (made.good) return { ...made, balcony, roomId };
        second ??= { ...made, balcony, roomId };
        break;
      }
    }
  }
  return second ?? (why || "There's no free stretch of wall there wide enough for a balcony.");
}

/** The commands that move, resize or restyle a balcony. One moved off the door it was made with gets a door where it goes, and the wall it left is put back. */
export function balconyChange(document: PlanDocument, elementId: Id, changes: ElementChanges, prefix: Id): PlanCommand[] | string {
  const level = document.levels.find((l) => l.elements?.[elementId]);
  const balcony = level?.elements?.[elementId];
  const simple: PlanCommand[] = [{ type: "updateElement", elementId, changes }];
  const door = balcony?.kind === "balcony" && balcony.door ? level!.openings[balcony.door.id] : undefined;
  if (balcony?.kind !== "balcony" || !door) return simple;
  const { door: _door, ...rest } = balcony;
  void _door;
  const { wallId = rest.wallId, offset = rest.offset, width = rest.width, depth = rest.depth, balustrade = rest.balustrade } = changes;
  if (door.wallId === wallId && door.offset >= offset - 1e-6 && door.offset + door.width <= offset + width + 1e-6) return simple;
  const off: PlanCommand = { type: "deleteElement", elementId };
  const without = applyCommand(document, off);
  if (!without.ok) return without.issues[0]?.message ?? "The balcony can't be moved.";
  const made = balconyCommands(without.document, { ...rest, wallId, offset: roundToPrecision(offset), width: roundToPrecision(width), depth, ...(balustrade ? { balustrade } : {}) }, prefix);
  return typeof made === "string" ? made : [off, ...made.commands];
}

/** The stretches of a floor's outside walls that a room lies behind, longest first. */
export function roomFronts(document: PlanDocument, roomId: Id): Array<{ wallId: Id; from: number; to: number }> {
  const level = document.levels.find((l) => l.rooms[roomId]);
  if (!level) return [];
  const out: Array<{ wallId: Id; from: number; to: number }> = [];
  for (const [wallId, axis] of deriveLevelGeometry(level).axes) {
    if (axis.wall.role !== "external") continue;
    const inside = (s: number): Point2 => ({ x: axis.start.x + axis.dir.x * s + axis.normal.x * (axis.wall.thickness / 2 + 0.2), y: axis.start.y + axis.dir.y * s + axis.normal.y * (axis.wall.thickness / 2 + 0.2) });
    const behind: number[] = [];
    for (let s = 0.05; s < axis.length; s += 0.1) if (roomAtPoint(level, inside(s)) === roomId) behind.push(s);
    if (behind.length > 5) out.push({ wallId, from: roundToPrecision(behind[0]), to: roundToPrecision(behind[behind.length - 1]) });
  }
  return out.sort((a, b) => b.to - b.from - (a.to - a.from));
}
