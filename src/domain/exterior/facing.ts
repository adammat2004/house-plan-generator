import { analyzeEnvelope, type EnvelopeSide } from "../geometry/envelope";
import type { Level } from "../plan/types";

/**
 * The house as seen from the street: which compass side is the front, and
 * which are its left and right as someone standing in front of it sees them.
 * The back is the side the ground floor's rear wall faces (the garden), else
 * north, so the front is south unless a garden side is marked.
 */

/** As a person looking at the house from the street describes it. */
export type StreetSide = "front" | "back" | "left" | "right";

const CLOCKWISE: EnvelopeSide[] = ["north", "east", "south", "west"];

/** The compass side the back of the house faces. */
export function rearSideOf(ground: Level | undefined): EnvelopeSide {
  if (!ground?.rearWallId) return "north";
  const env = analyzeEnvelope(ground);
  return (env.ok && env.info.sideOfWall[ground.rearWallId]) || "north";
}

/** The compass side for a side of the house as seen from the street. */
export function compassSide(side: StreetSide, rear: EnvelopeSide): EnvelopeSide {
  const turn = { back: 0, right: 1, front: 2, left: 3 }[side];
  return CLOCKWISE[(CLOCKWISE.indexOf(rear) + turn) % 4];
}

/** A compass side of the house as seen from the street. */
export function streetSide(side: EnvelopeSide, rear: EnvelopeSide): StreetSide {
  return (["back", "right", "front", "left"] as const)[(CLOCKWISE.indexOf(side) - CLOCKWISE.indexOf(rear) + 4) % 4];
}

/** A gabled piece longer than this times its width keeps its ridge along its length, whichever way the gables are asked to face. */
export const GABLE_TURN_RATIO = 1.8;

/** The axis a gabled roof's ridge runs along over a w × d piece: the asked one when it's squarish enough, else its length. */
export function ridgeAlongX(w: number, d: number, ridge?: "x" | "y"): boolean {
  const squarish = Math.max(w, d) <= GABLE_TURN_RATIO * Math.min(w, d);
  return ridge && squarish ? ridge === "x" : w >= d - 1e-6;
}

/** The plan axis a ridge runs along when the gable ends face `gables`: "front" puts them toward the street, "sides" to the left and right. */
export function ridgeAxis(gables: "front" | "sides", rear: EnvelopeSide): "x" | "y" {
  const frontToBack: "x" | "y" = rear === "north" || rear === "south" ? "y" : "x";
  return gables === "front" ? frontToBack : frontToBack === "y" ? "x" : "y";
}
