import type { PlanCommand } from "../commands";
import { GROUND_LABEL, GROUND_LAYER } from "../exterior/catalog";
import { elementRect } from "../exterior/elementRect";
import { compassSide, rearSideOf, streetSide, type StreetSide } from "../exterior/facing";
import { balconiesOf, garageFronts, groundOver, groundRect, groundsClash, groundsOf, placeGround, plotRound, rectOverlap, sideFrame, sideOfGround } from "../exterior/grounds";
import { analyzeEnvelope } from "../geometry/envelope";
import { overlapArea, rectToPolygon } from "../geometry/polygons";
import type { Rect } from "../geometry/vector";
import type { Ground, NewGround, PlanDocument } from "../plan/types";
import type { Site } from "../project/site";

/**
 * Patios, driveways, garages, pools and the rest put round a new layout of the
 * house: each as far from it, and on the same side as seen from the street,
 * as it was from the old one. One the new house is in the way of goes where
 * one usually would, on that side if there's room.
 */

type Span = ReturnType<ReturnType<typeof sideFrame>["span"]>;
/** Nearer the house than this, a patio is laid against it, m. */
const AGAINST = 0.3;
const TOUCH = 1e-2;

/** Where a stretch goes along one direction when the house it stands by goes from `was` to `now`: as far past the end it was past, else as far along. */
function beside([a, b]: [number, number], was: [number, number], now: [number, number]): number {
  if (a >= was[1] - TOUCH) return now[1] + (a - was[1]);
  if (b <= was[0] + TOUCH) return now[0] - (was[0] - b) - (b - a);
  const share = ((a + b) / 2 - was[0]) / Math.max(was[1] - was[0], 0.01);
  return now[0] + share * (now[1] - now[0]) - (b - a) / 2;
}

interface GardenOptions {
  site?: Site;
  /** Where the old house's garages opened onto the street, those that went included: a drive to one runs to the garage there is now. */
  garages: ReturnType<typeof garageFronts>;
}

/** The garden of `from` put round the house `current` gives. `run` applies commands to it, and says whether they were taken. */
export function carryGarden(from: PlanDocument, current: () => PlanDocument, run: (commands: PlanCommand[]) => boolean, { site, garages: fronts }: GardenOptions): { kept: string[]; lost: string[] } {
  const old = from.levels[0];
  const kept: string[] = [];
  const lost: string[] = [];
  for (const part of old.bareGarden ?? []) run([{ type: "setBareGarden", part, bare: true }]);
  const [before, after] = [analyzeEnvelope(old), analyzeEnvelope(current().levels[0])];
  const items = groundsOf(old);
  if (!items.length || !before.ok || !after.ok) return { kept, lost };

  const [wasRear, nowRear] = [rearSideOf(old), rearSideOf(current().levels[0])];
  const [wasFront, nowFront] = [sideFrame(compassSide("front", wasRear)), sideFrame(compassSide("front", nowRear))];
  const [was, now] = [wasFront.span(before.info.outsideRect), nowFront.span(after.info.outsideRect)];
  const across = (s: Span): [number, number] => [s.u0, s.u1];
  const out = (s: Span): [number, number] => [s.v0, s.v1];

  const mapped = (g: Ground): Rect => {
    const s = wasFront.span(groundRect(g));
    const u = beside(across(s), across(was), across(now));
    // What stands beside the house keeps its distance from the front of it.
    const v = s.v1 <= was.v0 + TOUCH || s.v0 >= was.v1 - TOUCH ? beside(out(s), out(was), out(now)) : now.v1 - (was.v1 - s.v0);
    return nowFront.rect(u, u + s.u1 - s.u0, v, v + s.v1 - s.v0);
  };
  const fits = (g: Ground, r: Rect): boolean => {
    const doc = current();
    const level = doc.levels[0];
    const round = plotRound(level, site);
    if (round?.given && (r.minX < round.plot.minX - TOUCH || r.maxX > round.plot.maxX + TOUCH || r.minY < round.plot.minY - TOUCH || r.maxY > round.plot.maxY + TOUCH)) return false;
    if (overlapArea(rectToPolygon(r), { outer: after.info.outsideRing, holes: [] }) > TOUCH) return false;
    // Paving may run into paving, as a drive does into a patio beside it, and under a pergola or a tree; not under a garage.
    const building = (o: Ground) => GROUND_LAYER[o.kind] === "building";
    const paving = GROUND_LAYER[g.kind] === "paving";
    const others = groundsOf(level).filter((o) => (paving ? building(o) : building(g) ? GROUND_LAYER[o.kind] !== "edge" : groundsClash({ ...g, ...groundOver(r, g.facing) } as Ground, o))).map(groundRect);
    const standing = !paving ? [...balconiesOf(doc), ...Object.values(level.elements ?? {}).flatMap((e) => elementRect(level, e) ?? [])] : [];
    return [...others, ...standing].every((o) => rectOverlap(o, r) < TOUCH);
  };

  // Garages first, so their drives can find them.
  for (const g of [...items].sort((a, b) => Number(b.kind === "garage") - Number(a.kind === "garage"))) {
    const { id: _id, position: _position, facing, ...rest } = g;
    void [_id, _position];
    const turned = compassSide(streetSide(facing, wasRear), nowRear);
    const side: StreetSide = streetSide(sideOfGround(old, g), wasRear);
    const s = wasFront.span(groundRect(g));
    const usual = (on?: StreetSide): NewGround | null => {
      const spot = placeGround(current().levels[0], g.kind, { ...(on ? { side: on } : {}), width: g.width, depth: g.depth, avoid: balconiesOf(current()), ...(site ? { site } : {}) });
      return typeof spot === "string" ? null : ({ ...rest, ...spot, ...("roof" in g ? { roof: g.roof } : {}) } as NewGround);
    };
    const same = (): NewGround | null => {
      const r = mapped(g);
      return fits(g, r) ? ({ ...rest, ...groundOver(r, turned) } as NewGround) : null;
    };
    const ledToGarage = g.kind === "driveway" && fronts.some((f) => Math.min(f.u1, s.u1) - Math.max(f.u0, s.u0) > 0.5);
    const against = g.kind === "patio" && patioTouches(g, before.info.outsideRect);
    /** A drive to a garage runs to it again, only as long as it now has to be. */
    const toGarage = (): NewGround | null => {
      const spot = placeGround(current().levels[0], "driveway", { width: g.width, ...(site ? { site } : {}) });
      return typeof spot === "string" || !garageFronts(current().levels[0]).length ? null : ({ ...rest, ...spot } as NewGround);
    };
    const tries = ledToGarage ? [toGarage, same, () => usual()] : against ? [() => usual(side), same] : [same, () => usual(side), () => usual()];
    let put: NewGround | undefined;
    for (const find of tries) {
      const ground = find();
      if (!ground || !run([{ type: "addGround", ground }])) continue;
      put = ground;
      break;
    }
    const label = g.kind === "garage" ? "detached garage" : GROUND_LABEL[g.kind].toLowerCase();
    // A drive to a garage is at least as wide as the garage, which may be wider than it was.
    const resized = put && Math.abs(put.width - g.width) > 0.05 ? ` (now ${put.width.toFixed(1)} m wide, from ${g.width.toFixed(1)} m)` : "";
    if (put) kept.push(`the ${label}${resized}`);
    else lost.push(`the ${label} (there's no room for it round the new house)`);
  }
  return { kept: [...new Set(kept)], lost };
}

function patioTouches(g: Ground, house: Rect): boolean {
  const r = groundRect(g);
  return rectOverlap({ minX: r.minX - AGAINST, maxX: r.maxX + AGAINST, minY: r.minY - AGAINST, maxY: r.maxY + AGAINST }, house) > 0;
}
