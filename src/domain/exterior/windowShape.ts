import { roundToPrecision } from "../geometry/numeric";
import type { Opening, Window, WindowShape } from "../plan/types";

/** What changes when a window is given another shape: a round one becomes as wide as it's high, about its own middle, and only a square one keeps shutters. */
export function shapeChanges(window: Window, shape: WindowShape | null) {
  if (shape !== "round") return { shape, ...(shape ? { shutters: null } : {}) };
  const across = Math.min(window.width, window.height);
  return {
    shape,
    shutters: null,
    width: across,
    height: across,
    offset: roundToPrecision(window.offset + (window.width - across) / 2),
    sillHeight: roundToPrecision(window.sillHeight + (window.height - across) / 2),
  };
}

/** A shutter is half its window wide, up to a width that still hangs well, this far clear of the frame, m. */
export const SHUTTER_GAP = 0.06;
export const shutterWidth = (windowWidth: number) => Math.min(windowWidth / 2, 0.8);

/** Whether open shutters have bare wall on both sides of a window: nothing under them, and no corner to run past. */
export function roomForShutters(window: Window, openings: readonly Opening[], wallLength: number): boolean {
  const out = SHUTTER_GAP + shutterWidth(window.width);
  const [from, to] = [window.offset - out, window.offset + window.width + out];
  return from >= 0 && to <= wallLength && openings.every((o) => o.id === window.id || o.wallId !== window.wallId || o.offset >= to || o.offset + o.width <= from);
}
