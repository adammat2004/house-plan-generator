import { EXTENSION_LIMITS } from "@/domain/exterior/catalog";
import { extensionReach, extensionWallIds, type ExtensionParts } from "@/domain/exterior/extensions";
import { roundToPrecision } from "@/domain/geometry/numeric";
import { SIDE_NORMAL } from "@/domain/geometry/outline";
import type { WallAxis } from "@/domain/geometry/walls";
import type { ExtensionChanges } from "@/domain/commands";
import type { Id, Level, Point2 } from "@/domain/plan/types";
import { nearestWall, outsideAxes, SNAP, STEP } from "./elementPlacement";

/**
 * What dragging an extension's handles does to its size and place, in plan
 * metres. "left" and "right" are as seen facing its front from outside.
 */

export const GRIPS = ["topLeft", "topRight", "bottomLeft", "bottomRight", "left", "right", "front", "top", "back"] as const;
export type Grip = (typeof GRIPS)[number];

/** What the handles stand round: an extension, or something in the garden. Width and depth are across its front and back from it. */
export interface Handled extends Boxed {
  kind: "extension" | "ground";
  id: Id;
  /** What it's called on its buttons: "extension", "patio". */
  noun: string;
}
type Boxed = Pick<ExtensionParts, "facing" | "rect" | "width" | "depth" | "height">;

/** An extension as the handles see it; `top` is how high its walls go, for one of several storeys. */
export const handledExtension = (x: ExtensionParts, top = x.height): Handled => ({ kind: "extension", id: x.extension.id, noun: "extension", facing: x.facing, rect: x.rect, width: x.width, depth: x.depth, height: top });

/** How far a drag has gone: along the house to the right, out from it, and up. */
export interface Travel {
  along: number;
  out: number;
  up: number;
}

/** An extension's own directions on the plan: along its front, left to right, and out from the house. */
export function extensionFrame(x: Boxed): { along: Point2; out: Point2; back: Point2 } {
  const out = SIDE_NORMAL[x.facing];
  const along = { x: -out.y || 0, y: out.x || 0 };
  const mid = { x: (x.rect.minX + x.rect.maxX) / 2, y: (x.rect.minY + x.rect.maxY) / 2 };
  return { along, out, back: { x: mid.x - (out.x * x.depth) / 2, y: mid.y - (out.y * x.depth) / 2 } };
}

/** A point on an extension's box: `s` along its front from the left (0 to 1), `d` out from the house (0 to 1). */
export function extensionPoint(x: Boxed, s: number, d: number): Point2 {
  const { along, out, back } = extensionFrame(x);
  const a = (s - 0.5) * x.width;
  return { x: back.x + along.x * a + out.x * d * x.depth, y: back.y + along.y * a + out.y * d * x.depth };
}

const within = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));
const step = (v: number) => roundToPrecision(Math.round(v / STEP) * STEP);

/** The size and place (height being its top storey's) a handle dragged this far asks for, in 5 cm steps, within what an extension and its wall allow. */
export function resized(level: Level, x: ExtensionParts, grip: Grip, travel: Travel): ExtensionChanges {
  const { width, depth, height } = EXTENSION_LIMITS;
  const reach = extensionReach(level, x);
  const changes: ExtensionChanges = {};
  if (grip === "left" || grip === "topLeft" || grip === "bottomLeft") {
    const right = x.offset + x.width;
    const w = within(step(x.width - travel.along), width.min, Math.min(width.max, right - reach.min));
    Object.assign(changes, { offset: roundToPrecision(right - w), width: roundToPrecision(w) });
  }
  if (grip === "right" || grip === "topRight" || grip === "bottomRight") changes.width = roundToPrecision(within(step(x.width + travel.along), width.min, Math.min(width.max, reach.max - x.offset)));
  if (grip === "front" || grip === "bottomLeft" || grip === "bottomRight") changes.depth = within(step(x.depth + travel.out), depth.min, depth.max);
  if (grip === "top" || grip === "topLeft" || grip === "topRight") changes.height = within(step(x.height + travel.up), height.min, height.max);
  return changes;
}

/** The house's own outside walls, extensions left out: what an extension can stand against. */
export function houseAxes(level: Level): Map<Id, WallAxis> {
  const own = extensionWallIds(level);
  return new Map([...outsideAxes(level)].filter(([id]) => !own.has(id)));
}

/** The width a new extension takes on a wall: the usual, or less where the wall is short. */
export function newExtensionWidth(axis: WallAxis): number {
  const room = axis.length - Math.max(0.6, 2 * axis.wall.thickness) + axis.wall.thickness;
  return Math.max(EXTENSION_LIMITS.width.min, Math.min(EXTENSION_LIMITS.width.default, Math.floor(room / STEP) * STEP));
}

/**
 * Where an extension goes when the middle of its back is wanted at a plan
 * point: against the nearest wall of the house, its middle snapping to the
 * wall's. Positions along the wall it's on now count from that whole wall's
 * start, as if the extension weren't splitting it.
 */
export function movedTo(level: Level, x: ExtensionParts, to: Point2): ExtensionChanges | null {
  const axes = houseAxes(level);
  const near = nearestWall(axes, to, Infinity);
  if (!near) return null;
  const { along, back } = extensionFrame(x);
  const travel = (to.x - back.x) * along.x + (to.y - back.y) * along.y;
  if (near.wallId === x.hostWallId || near.wallId === x.beyondWallId || onHost(x, axes, near.wallId, to)) {
    const { min, max } = extensionReach(level, x);
    return { wallId: x.hostWallId, offset: roundToPrecision(within(nearEdge(x.offset + x.width / 2 + travel, x.width, (min + max) / 2), min, max - x.width)) };
  }
  const axis = axes.get(near.wallId)!;
  return { wallId: near.wallId, offset: nearEdge(near.along, x.width, axis.length / 2) };
}

/** Whether a point is still over the stretch of wall the extension itself hides, which has no outside wall of its own. */
function onHost(x: ExtensionParts, axes: ReadonlyMap<Id, WallAxis>, nearestId: Id, to: Point2): boolean {
  const { along, out, back } = extensionFrame(x);
  const across = Math.abs((to.x - back.x) * along.x + (to.y - back.y) * along.y);
  if (across > x.width / 2) return false;
  const gap = Math.abs((to.x - back.x) * out.x + (to.y - back.y) * out.y);
  const near = axes.get(nearestId)!;
  const past = Math.abs((to.x - near.start.x) * near.normal.x + (to.y - near.start.y) * near.normal.y) - near.wall.thickness / 2;
  return gap <= past;
}

/** The near edge of something `width` wide centred here: exactly on the middle when close to it, else to the nearest 5 cm. */
export const nearEdge = (centre: number, width: number, middle: number) => (Math.abs(centre - middle) <= SNAP ? roundToPrecision(middle - width / 2) : step(centre - width / 2));
