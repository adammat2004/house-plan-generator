import { analyzeEnvelope } from "@/domain/geometry/envelope";
import { deriveLevelGeometry } from "@/domain/geometry/derive";
import { pointAtParam, type WallAxis } from "@/domain/geometry/walls";
import { BAY } from "@/domain/exterior/catalog";
import type { Id, PlanDocument, Window } from "@/domain/plan/types";
import { glazingBars, type Box } from "./houseModel";

/**
 * A bay: a window standing out from its wall on a base of its own, its front
 * narrower than its back so the sides look out at an angle, under a small
 * flat roof. It's a window like any other in the plan, so it moves, resizes
 * and goes with the wall as one; everything here is read off it.
 */

const FRAME = 0.06;
const POST = 0.07;
const HEAD = 0.1;
const CAP = 0.12;

/** How much narrower each end of the front is than the back, m. */
export const bayTaper = (width: number) => Math.min(BAY.angled, width * 0.22);

type Piece = Partial<Box> & { grow?: number };

/** A slab of the bay between two heights: the whole of its shape in plan, `grow` larger all round. */
function slab(axis: WallAxis, o: Window, kind: Box["kind"], z0: number, z1: number, { grow = 0, ...extra }: Piece = {}): Box {
  const half = axis.wall.thickness / 2;
  const mid = pointAtParam(axis, o.offset + o.width / 2);
  // Outside walls run counterclockwise, so out is to the right of the axis: the box's +z.
  const out = half + (BAY.depth + grow) / 2;
  return {
    kind,
    center: { x: mid.x - axis.normal.x * out, y: mid.y - axis.normal.y * out },
    z0,
    length: o.width + 0.1 + grow * 2,
    depth: BAY.depth + grow,
    height: z1 - z0,
    angle: Math.atan2(axis.dir.y, axis.dir.x),
    taper: bayTaper(o.width),
    openingId: o.id,
    ...extra,
  };
}

/** The bay standing out from a window, up from its floor; `cut` is where a cutaway slices it. */
export function bayBoxes(axis: WallAxis, o: Window, wallHeight: number, cut = Infinity): Box[] {
  const { wall } = axis;
  const finish = wall.finish ? { finish: { exterior: wall.finish, ...(wall.finishColour ? { colour: wall.finishColour } : {}) } } : {};
  const bottom = Math.min(o.sillHeight, cut);
  const top = Math.min(o.sillHeight + o.height, wallHeight - 0.05);
  const pane = Math.min(top, cut);
  const out: Box[] = [];
  if (bottom > 0.01) out.push(slab(axis, o, "cladding", 0, bottom, finish));
  if (pane - bottom < FRAME * 2) return out;
  out.push(slab(axis, o, "frame", bottom, bottom + FRAME, { grow: 0.03 }), slab(axis, o, "glass", bottom + FRAME, pane, { grow: -0.03 }));
  if (cut >= top + HEAD + CAP) out.push(slab(axis, o, "frame", top, top + HEAD, { grow: 0.02 }), slab(axis, o, "roof", top + HEAD, top + HEAD + CAP, { grow: 0.1 }));

  // The posts at its corners and the bars across its front.
  const half = wall.thickness / 2;
  const a = bayTaper(o.width);
  const [s0, s1] = [o.offset - 0.05, o.offset + o.width + 0.05];
  const angle = Math.atan2(axis.dir.y, axis.dir.x);
  const stick = (from: number, to: number, d: number, z0: number, z1: number, thick: number) => {
    const p = pointAtParam(axis, (from + to) / 2);
    if (z1 - z0 < 0.01) return;
    out.push({ kind: "frame", center: { x: p.x - axis.normal.x * (half + d), y: p.y - axis.normal.y * (half + d) }, z0, length: to - from, depth: thick, height: z1 - z0, angle, openingId: o.id });
  };
  stick(s0, s0 + POST, POST / 2, bottom, pane, POST);
  stick(s1 - POST, s1, POST / 2, bottom, pane, POST);
  stick(s0 + a, s0 + a + POST, BAY.depth - POST / 2, bottom, pane, POST);
  stick(s1 - a - POST, s1 - a, BAY.depth - POST / 2, bottom, pane, POST);
  for (const bar of glazingBars(o.style ?? "casement", s0 + a + POST, s1 - a - POST, bottom + FRAME, top)) {
    if (bar.z0 < pane) stick(bar.s0, bar.s1, BAY.depth - 0.03, bar.z0, Math.min(bar.z1, pane), 0.05);
  }
  return out;
}

export interface BuiltBay {
  wallId: Id;
  level: number;
  boxes: Box[];
}

const baysOf = (plan: PlanDocument, i: number) => {
  const level = plan.levels[i];
  const env = analyzeEnvelope(level);
  if (!env.ok) return [];
  const { axes } = deriveLevelGeometry(level);
  return Object.values(level.openings).flatMap((o) => {
    const axis = o.kind === "window" && o.bay ? axes.get(o.wallId) : undefined;
    return axis && axis.wall.role === "external" ? [{ o: o as Window, axis, side: env.info.sideOfWall[o.wallId] }] : [];
  });
};

/** The walling between a bay and the one right above it, so the two read as one bay over both floors. */
export function bayJoins(plan: PlanDocument, top = plan.levels.length - 1): BuiltBay[] {
  const out: BuiltBay[] = [];
  for (let i = 1; i <= top; i++) {
    const below = baysOf(plan, i - 1);
    for (const { o, axis, side } of baysOf(plan, i)) {
      const at = pointAtParam(axis, o.offset + o.width / 2);
      const under = below.find((b) => {
        const p = pointAtParam(b.axis, b.o.offset + b.o.width / 2);
        return b.side === side && Math.hypot(p.x - at.x, p.y - at.y) < 0.4;
      });
      if (!under) continue;
      const from = plan.levels[i - 1].elevation + Math.min(under.o.sillHeight + under.o.height, under.axis.wall.height - 0.05) + HEAD + CAP;
      const { wall } = axis;
      const finish = wall.finish ? { finish: { exterior: wall.finish, ...(wall.finishColour ? { colour: wall.finishColour } : {}) } } : {};
      if (plan.levels[i].elevation - from > 0.01) out.push({ wallId: o.wallId, level: i, boxes: [slab(axis, o, "cladding", from, plan.levels[i].elevation, finish)] });
    }
  }
  return out;
}

/** Every bay of the house as it stands, for the elevations. */
export function buildBays(plan: PlanDocument): BuiltBay[] {
  const each = plan.levels.flatMap((level, i) =>
    baysOf(plan, i).map(({ o, axis }) => ({ wallId: o.wallId, level: i, boxes: bayBoxes(axis, o, axis.wall.height).map((b) => ({ ...b, z0: b.z0 + level.elevation })) })),
  );
  return [...each, ...bayJoins(plan)];
}
