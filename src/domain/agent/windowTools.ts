import { z } from "zod";
import { WINDOW_STYLES } from "../exterior/catalog";
import { applyCommand, type PlanCommand } from "../commands";
import { roomWalls } from "../design/analysis";
import { deriveLevelGeometry, openingHostIntervals } from "../geometry/derive";
import type { EnvelopeSide } from "../geometry/envelope";
import { roundToPrecision } from "../geometry/numeric";
import { WINDOW_PRESET } from "../plan/defaults";
import type { Level, PlanDocument, RoomType, Window, WindowStyle } from "../plan/types";
import { wallsFacing } from "./exteriorTools";
import { withKnockOns } from "./knockOns";
import type { AgentTool, ToolOutcome } from "./types";
import { placeOpening } from "./tools";
import { PRIVATE_ROOMS, windowRooms } from "./windowRooms";

/**
 * Window sizes, for the assistant. "Big windows at the front" means the
 * rooms people sit, cook and sleep in: a bathroom that happens to face the
 * street keeps its small, high window.
 */

/** Rooms a large window suits. */
const LIVED_IN: ReadonlySet<RoomType> = new Set(["living", "kitchen", "kitchen_dining", "dining", "bedroom", "primary_bedroom", "office", "hall", "unspecified", "other"]);
/** Rooms with worktops under their windows. */
const WORKTOPS: ReadonlySet<RoomType> = new Set(["kitchen", "kitchen_dining"]);

const SIZES = {
  small: { width: 0.7, height: 0.9, sillHeight: 1.2 },
  usual: WINDOW_PRESET,
  large: { width: 2.4, height: 1.6, sillHeight: 0.5 },
} as const;
/** Clear wall kept at the ends of a room's wall and beside a door or another window, m. */
const EDGE = 0.15;
const BETWEEN = 0.3;

const fail = (code: string, message: string): ToolOutcome => ({ ok: false, code, message });
const m = (v: number) => v.toFixed(1);

const input = z.object({
  size: z.enum(["small", "usual", "large"]),
  widthM: z.number().min(0.4).max(4).optional().describe("Only when the user gives a width."),
  roomId: z.string().min(1).optional().describe("Only this room's windows. A bathroom's are made large only when it's given here."),
  side: z.enum(["north", "south", "east", "west"]).optional().describe("Only windows on this side of the house, as drawn on the plan. The street front is the summary's streetSide."),
  floor: z.number().int().min(0).max(2).optional().describe("0 is the ground floor."),
  style: z.enum(WINDOW_STYLES).optional().describe("How the resized windows are divided, when the user asks."),
});

/** How wide a window can be about its middle, between its room's corners and its neighbours. */
function widened(level: Level, w: Window, width: number): { offset: number; width: number } {
  const mid = w.offset + w.width / 2;
  const span = openingHostIntervals(deriveLevelGeometry(level), w.wallId).find(([a, b]) => mid > a && mid < b);
  if (!span) return { offset: w.offset, width: w.width };
  let [from, to] = [span[0] + EDGE, span[1] - EDGE];
  for (const o of Object.values(level.openings)) {
    if (o.wallId !== w.wallId || o.id === w.id) continue;
    if (o.offset > mid) to = Math.min(to, o.offset - BETWEEN);
    else from = Math.max(from, o.offset + o.width + BETWEEN);
  }
  const fitted = Math.min(width, Math.floor((to - from) * 20) / 20);
  if (fitted <= 0) return { offset: w.offset, width: w.width };
  return { offset: roundToPrecision(Math.min(Math.max(mid - fitted / 2, from), to - fitted)), width: roundToPrecision(fitted) };
}

const resizeWindows: AgentTool<typeof input> = {
  name: "resize_windows",
  description:
    "Make windows larger or smaller where they are: all of them, or only those on one side of the house, one floor or in one room. Use it for 'big front windows'. Large windows go to living spaces, kitchens, bedrooms and halls; bathrooms, WCs, utility rooms and garages keep theirs unless the user names the room and you pass its roomId. Rooms on that side with no window at all get one when the windows are made large.",
  input,
  run({ document, idPrefix }, { size, widthM, roomId, side, floor, style }) {
    const levels = floor === undefined ? document.levels : document.levels[floor] ? [document.levels[floor]] : [];
    if (!levels.length) return fail("not-found", "The house doesn't have that floor.");
    if (roomId && !levels.some((l) => l.rooms[roomId])) return fail("not-found", `There is no room with id "${roomId}" there.`);
    const target = SIZES[size];
    const width = widthM ?? target.width;
    const touched = new Set<string>();
    const left = new Set<string>();
    /** Halls with no window on that side, which don't get one. */
    const bare = new Set<string>();
    let doc: PlanDocument = document;
    let made = 0;
    let added = 0;
    let step = 0;
    const run = (command: PlanCommand) => {
      const result = applyCommand(doc, { ...command, idPrefix: `${idPrefix}s${step++}-` });
      if (result.ok) doc = result.document;
      return result.ok;
    };
    for (const { id } of levels) {
      const now = () => doc.levels.find((l) => l.id === id)!;
      const level = now();
      const walls = new Set(wallsFacing(level, side));
      const rooms = windowRooms(level);
      const suits = (type: RoomType) => size !== "large" || LIVED_IN.has(type);
      for (const w of Object.values(level.openings)) {
        const room = level.rooms[rooms.get(w.id) ?? ""];
        if (w.kind !== "window" || w.bay || !walls.has(w.wallId) || !room || (roomId && room.id !== roomId)) continue;
        if (!roomId && (!suits(room.type) || (PRIVATE_ROOMS.has(room.type) && size !== "small"))) {
          left.add(room.name);
          continue;
        }
        const place = widened(now(), w, width);
        // Never smaller when larger was asked for: a tight wall leaves the window as wide as it is.
        if (size === "large" && place.width < w.width) Object.assign(place, { offset: w.offset, width: w.width });
        const top = level.walls[w.wallId].height - 0.2;
        const sillHeight = size === "large" ? (PRIVATE_ROOMS.has(room.type) || WORKTOPS.has(room.type) ? w.sillHeight : Math.min(w.sillHeight, target.sillHeight)) : target.sillHeight;
        const height = Math.min(size === "large" ? Math.max(w.sillHeight + w.height, target.sillHeight + target.height) : target.sillHeight + target.height, top) - sillHeight;
        const changes = { ...place, sillHeight, height: roundToPrecision(height), ...(style ? { style: style === "casement" ? null : style } : {}) };
        const same = changes.width === w.width && changes.height === w.height && changes.sillHeight === w.sillHeight && !style;
        if (!same && run({ type: "updateOpening", openingId: w.id, changes })) {
          made++;
          touched.add(room.id);
        }
      }
      if (size !== "large" || (!side && !roomId)) continue;
      // A lived-in room on that side with no window there has nothing to enlarge, so it gets one.
      for (const room of Object.values(level.rooms)) {
        if (roomId ? room.id !== roomId : !LIVED_IN.has(room.type)) continue;
        const facing = roomWalls(level, room.id).filter((w) => w.external && walls.has(w.wallId) && (!side || w.side === side));
        if (!facing.length || Object.values(level.openings).some((o) => rooms.get(o.id) === room.id && walls.has(o.wallId))) continue;
        if (!roomId && room.type === "hall") {
          bare.add(room.name);
          continue;
        }
        const [longest] = facing.sort((a, b) => b.to - b.from - (a.to - a.from));
        const spot = firstFit(now(), longest.wallId, longest.from, longest.to, [width, 1.8, 1.2]);
        const sillHeight = WORKTOPS.has(room.type) ? WINDOW_PRESET.sillHeight : target.sillHeight;
        const height = Math.min(target.sillHeight + target.height, level.walls[longest.wallId].height - 0.2) - sillHeight;
        const match = lookOf(doc, longest.side, style);
        if (spot && run({ type: "addOpening", levelId: level.id, opening: { id: `${idPrefix}new${step}`, kind: "window", wallId: longest.wallId, ...spot, height: roundToPrecision(height), sillHeight, ...match } })) {
          added++;
          touched.add(room.id);
        }
      }
    }
    const kept = left.size ? ` ${[...left].join(", ")} kept ${left.size > 1 ? "their" : "its"} own.` : "";
    const none = bare.size ? ` ${[...bare].join(", ")} had no window there and ${bare.size > 1 ? "were" : "was"} left without.` : "";
    if (!made && !added) return fail("no-change", left.size ? `The only windows there are in ${[...left].join(", ")}, which keep theirs small.` : "No window there could change: they're already that size, or there's no wall to spare.");
    const names = [...touched].map((id) => doc.levels.flatMap((l) => Object.values(l.rooms)).find((r) => r.id === id)!.name);
    const did = [made ? `Made ${made} window${made > 1 ? "s" : ""} ${size === "usual" ? "the usual size" : size}` : "", added ? `${made ? "added" : "Added"} ${added} large window${added > 1 ? "s" : ""}` : ""].filter(Boolean).join(" and ");
    return { ok: true, kind: "change", document: doc, summary: `${did}, up to ${m(width)} m wide (${names.join(", ")}).${kept}${none}`, roomIds: [...touched] };
  },
};

/** A new window's glazing and shutters: those most windows on that side already have, unless a style was asked for. */
function lookOf(doc: PlanDocument, side: EnvelopeSide, asked?: WindowStyle): Pick<Window, "style" | "shutters"> {
  const looks = new Map<string, { count: number; look: Pick<Window, "style" | "shutters"> }>();
  for (const level of doc.levels) {
    const walls = new Set(wallsFacing(level, side));
    for (const o of Object.values(level.openings)) {
      if (o.kind !== "window" || o.bay || !walls.has(o.wallId)) continue;
      const look = { ...(o.style ? { style: o.style } : {}), ...(o.shutters ? { shutters: true } : {}) };
      const key = JSON.stringify(look);
      looks.set(key, { count: (looks.get(key)?.count ?? 0) + 1, look });
    }
  }
  const [usual] = [...looks.values()].sort((a, b) => b.count - a.count);
  const { style, shutters } = usual?.look ?? {};
  const divided = asked ?? style;
  return { ...(divided && divided !== "casement" ? { style: divided } : {}), ...(shutters ? { shutters } : {}) };
}

/** The first of some widths that fits on part of a wall, in its widest free stretch. */
function firstFit(level: Level, wallId: string, from: number, to: number, widths: number[]): { offset: number; width: number } | null {
  for (const width of widths) {
    const spot = placeOpening(level, wallId, from, to, width, null);
    if (spot) return { offset: spot.offset, width };
  }
  return null;
}

export const windowTools: AgentTool[] = [withKnockOns(resizeWindows as unknown as AgentTool)];
