import { applyCommand, type PlanCommand } from "../commands";
import { deriveLevelGeometry } from "../geometry/derive";
import { roundToPrecision } from "../geometry/numeric";
import type { Id, NewElement, Opening, PlanDocument, Point2 } from "../plan/types";
import { roomAtPoint } from "../design/analysis";

/**
 * A new balcony with a way out onto it. Where no door already opens onto its
 * stretch of wall, the window nearest its middle becomes a pair of glass
 * doors, else doors go in where there's room for them.
 */

type NewBalcony = Extract<NewElement, { kind: "balcony" }>;

/** Door widths tried, the best first: a pair of glass doors, then a single one. */
const WIDTHS = [1.8, 1.5, 1.2, 0.9];
const DOOR_HEIGHT = 2.1;
/** Kept clear at each end of the balcony, for its balustrade. */
const END = 0.1;

export interface BalconyPlan {
  commands: PlanCommand[];
  /** What was done about a door, to follow "Added a balcony"; empty when there was one already. */
  note: string;
}

/** The commands that add a balcony and its door, or why it can't go there. `prefix` starts the new door's id. */
export function balconyCommands(document: PlanDocument, balcony: NewBalcony, prefix: Id): BalconyPlan | string {
  const add: PlanCommand = { type: "addElement", element: balcony };
  const alone = applyCommand(document, add);
  if (!alone.ok) return alone.issues[0]?.message ?? "A balcony doesn't fit there.";
  const level = document.levels.find((l) => l.walls[balcony.wallId])!;
  const wall = level.walls[balcony.wallId];
  const [from, to] = [balcony.offset + END, balcony.offset + balcony.width - END];
  const middle = (from + to) / 2;
  const on = Object.values(level.openings).filter((o) => o.wallId === wall.id);
  if (on.some((o) => o.kind === "door" && !o.garage && o.offset < to && o.offset + o.width > from)) return { commands: [add], note: "" };

  const height = Math.min(DOOR_HEIGHT, roundToPrecision(wall.height - 0.05));
  const doorAt = (centre: number, width: number): Opening => ({ id: `${prefix}door`, kind: "door", wallId: wall.id, offset: roundToPrecision(Math.min(Math.max(centre - width / 2, from), to - width)), width, height, hinge: "start", swingSide: "left" });
  const attempt = (commands: PlanCommand[], note: string): BalconyPlan | null => {
    let current = alone.document;
    for (const command of commands) {
      const result = applyCommand(current, command);
      if (!result.ok) return null;
      current = result.document;
    }
    return { commands: [add, ...commands], note };
  };
  const widths = WIDTHS.filter((w) => w <= to - from + 1e-6);
  const centreOf = (o: Opening) => o.offset + o.width / 2;
  const windows = on.filter((o) => o.kind === "window" && centreOf(o) > from && centreOf(o) < to).sort((a, b) => Math.abs(centreOf(a) - middle) - Math.abs(centreOf(b) - middle));
  for (const window of windows)
    for (const width of widths) {
      const made = attempt([{ type: "deleteOpening", openingId: window.id }, { type: "addOpening", opening: doorAt(centreOf(window), width) }], ", with doors onto it in place of a window");
      if (made) return made;
    }
  for (const width of widths)
    for (let step = 0; step <= (to - from) / 2; step += 0.2)
      for (const centre of [middle + step, middle - step]) {
        const made = attempt([{ type: "addOpening", opening: doorAt(centre, width) }], ", with doors onto it");
        if (made) return made;
      }
  return { commands: [add], note: ". It has no door onto it yet: there was no room for one" };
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
