import { roundToPrecision } from "../geometry/numeric";
import type { Window, WindowShape } from "../plan/types";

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
