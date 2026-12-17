import type { AgentContext } from "@/domain/agent/request";
import { ELEMENT_LABEL } from "@/domain/exterior/catalog";
import { analyzeEnvelope, type EnvelopeSide } from "@/domain/geometry/envelope";
import { floorLabel, levelOf } from "@/domain/plan/levels";
import type { ExteriorElement, Id, Level, PlanDocument } from "@/domain/plan/types";
import type { Mode, Selection } from "./stores";

/**
 * The outside of the house as people talk about it: walls by which way they
 * face from the street (front, back, left and right side), floor by floor,
 * with the porches, chimneys and dormers on each. The back is the side the
 * ground floor's rear wall faces (the garden), else north.
 */

export type Facing = "front" | "back" | "left" | "right";

export const FACING_LABEL: Record<Facing, string> = { front: "Front", back: "Back", left: "Left side", right: "Right side" };
const FACING_ORDER: Facing[] = ["front", "left", "right", "back"];
const CLOCKWISE: EnvelopeSide[] = ["north", "east", "south", "west"];

export interface OutsideWall {
  wallId: Id;
  levelId: Id;
  side: EnvelopeSide;
  facing: Facing;
  /** "Front wall", or "Front wall 2" where a shaped house has several facing the same way. */
  name: string;
  length: number;
  elements: ExteriorElement[];
}

export interface OutsideFloor {
  level: Level;
  /** "Ground floor"; null in a house of one floor. */
  label: string | null;
  walls: OutsideWall[];
}

/** The compass side the back of the house faces. */
export function rearSide(plan: PlanDocument): EnvelopeSide {
  const ground = plan.levels[0];
  const env = analyzeEnvelope(ground);
  return env.ok && ground.rearWallId ? (env.info.sideOfWall[ground.rearWallId] ?? "north") : "north";
}

/** Which way a compass side faces, seen from the street. */
export function facingOf(side: EnvelopeSide, rear: EnvelopeSide): Facing {
  const turn = (CLOCKWISE.indexOf(side) - CLOCKWISE.indexOf(rear) + 4) % 4;
  return (["back", "right", "front", "left"] as const)[turn];
}

const wallLength = (level: Level, wallId: Id) => {
  const w = level.walls[wallId];
  const a = level.vertices[w.startVertexId];
  const b = level.vertices[w.endVertexId];
  return a && b ? Math.hypot(b.x - a.x, b.y - a.y) : 0;
};

/** Every outside wall, floor by floor, front first. */
export function outsideOf(plan: PlanDocument): OutsideFloor[] {
  const rear = rearSide(plan);
  return plan.levels.map((level, index) => {
    const env = analyzeEnvelope(level);
    const walls: OutsideWall[] = [];
    if (env.ok) {
      for (const facing of FACING_ORDER) {
        const side = (Object.keys(env.info.wallsFacing) as EnvelopeSide[]).find((s) => facingOf(s, rear) === facing)!;
        const ids = env.info.wallsFacing[side].filter((id) => level.walls[id]);
        ids.forEach((wallId, i) => {
          walls.push({
            wallId,
            levelId: level.id,
            side,
            facing,
            name: `${FACING_LABEL[facing]} wall${ids.length > 1 ? ` ${i + 1}` : ""}`,
            length: wallLength(level, wallId),
            elements: Object.values(level.elements ?? {}).filter((e) => e.wallId === wallId),
          });
        });
      }
    }
    return { level, label: plan.levels.length > 1 ? floorLabel(plan, index) : null, walls };
  });
}

/** An outside wall by id, with its floor. */
export function outsideWall(plan: PlanDocument, wallId: Id): (OutsideWall & { floorLabel: string | null }) | null {
  for (const floor of outsideOf(plan)) {
    const wall = floor.walls.find((w) => w.wallId === wallId);
    if (wall) return { ...wall, floorLabel: floor.label };
  }
  return null;
}

export const elementName = (e: ExteriorElement) => ELEMENT_LABEL[e.kind];

/**
 * What the user has picked, in words the assistant and the chat's "Talking
 * about" line share. Nothing for a selection the assistant can't act on.
 */
export function focusOf(plan: PlanDocument, selection: Selection): NonNullable<AgentContext["focus"]> | null {
  if (!selection) return null;
  if (selection.kind === "wall") {
    const wall = outsideWall(plan, selection.id);
    if (wall) return { kind: "wall", id: wall.wallId, side: wall.side, label: `${wall.name}${wall.floorLabel ? `, ${wall.floorLabel.toLowerCase()}` : ""}` };
    return { kind: "wall", id: selection.id, label: "Inside wall" };
  }
  if (selection.kind === "element") {
    for (const level of plan.levels) {
      const element = level.elements?.[selection.id];
      if (!element) continue;
      const wall = outsideWall(plan, element.wallId);
      return { kind: "element", id: element.id, label: wall ? `${elementName(element)} on the ${wall.name.toLowerCase()}` : elementName(element), ...(wall ? { side: wall.side } : {}) };
    }
    return null;
  }
  if (selection.kind === "room") {
    const room = levelOf(plan, selection.id)?.rooms[selection.id];
    return room ? { kind: "room", id: room.id, label: room.name } : null;
  }
  if (selection.kind === "opening") {
    const level = plan.levels.find((l) => l.openings[selection.id]);
    const opening = level?.openings[selection.id];
    if (!level || !opening) return null;
    const wall = outsideWall(plan, opening.wallId);
    const what = opening.kind === "door" ? "Door" : "Window";
    return { kind: "opening", id: opening.id, label: wall ? `${what} on the ${wall.name.toLowerCase()}` : what, ...(wall ? { side: wall.side } : {}) };
  }
  if (selection.kind === "house") return { kind: "house", id: selection.id, label: "The whole house" };
  return null;
}

/** What each turn tells the assistant about where the user is. */
export function agentContextOf(plan: PlanDocument, mode: Mode, selection: Selection): AgentContext {
  return { tab: mode, focus: focusOf(plan, selection) };
}
