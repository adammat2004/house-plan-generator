import { deriveLevelGeometry, openingHostIntervals } from "../../geometry/derive";
import { EPS, roundToPrecision } from "../../geometry/numeric";
import type { Id, Level, Opening } from "../../plan/types";

/**
 * Doors and windows making way for a wall that moves. Sliding a wall up to a
 * door in the wall it meets used to stop it there; now the door slides along,
 * staying on its own side of the wall that moved, so it still joins the same
 * rooms. Where the stretch left is too short it narrows, down to the least
 * that's still a usable door or window. What can't fit even so stays where it
 * is, and the edit is refused as before.
 */

/** Clear wall kept beside what had to move, where there's space for it, m. */
const GAP = 0.05;
const LEAST = { door: 0.7, window: 0.5 } as const;

export function openingsGiveWay(previous: Level, next: Level): Level {
  const was = deriveLevelGeometry(previous);
  const now = deriveLevelGeometry(next);
  const onWall = new Map<Id, Opening[]>();
  for (const o of Object.values(next.openings)) onWall.set(o.wallId, [...(onWall.get(o.wallId) ?? []), o]);
  let openings: Level["openings"] | null = null;
  for (const [wallId, hosted] of onWall) {
    const spans = openingHostIntervals(now, wallId);
    const inside = (o: Opening) => spans.some(([a, b]) => o.offset >= a - EPS && o.offset + o.width <= b + EPS);
    if (!spans.length || hosted.every(inside)) continue;
    const before = previous.walls[wallId] ? openingHostIntervals(was, wallId) : [];
    // The same stretch between the same two walls, however far those have moved; else the nearest.
    const stretchOf = (o: Opening): number => {
      const old = previous.openings[o.id];
      if (old?.wallId === wallId && before.length === spans.length) {
        const i = before.findIndex(([a, b]) => old.offset >= a - EPS && old.offset + old.width <= b + EPS);
        if (i >= 0) return i;
      }
      const middle = o.offset + o.width / 2;
      const away = spans.map(([a, b]) => Math.max(a - middle, middle - b, 0));
      return away.indexOf(Math.min(...away));
    };
    const byStretch = new Map<number, Opening[]>();
    for (const o of hosted) byStretch.set(stretchOf(o), [...(byStretch.get(stretchOf(o)) ?? []), o]);
    for (const [i, group] of byStretch) {
      if (group.every((o) => o.offset >= spans[i][0] - EPS && o.offset + o.width <= spans[i][1] + EPS)) continue;
      const placed = fitted(group.sort((a, b) => a.offset - b.offset), spans[i]);
      if (!placed) continue;
      openings ??= { ...next.openings };
      for (const o of placed) openings[o.id] = o;
    }
  }
  return openings ? { ...next, openings } : next;
}

/** The openings of one stretch of wall, in order, each as near where it was as they all allow; null when they don't fit. */
function fitted(group: Opening[], [from, to]: readonly [number, number]): Opening[] | null {
  const span = to - from;
  const between = GAP * (group.length - 1);
  const wanted = group.reduce((sum, o) => sum + o.width, 0) + between;
  const widths = group.map((o) => (wanted <= span ? o.width : Math.floor(((o.width * (span - between)) / (wanted - between)) * 1000) / 1000));
  // A garage door or a bay only works at its own size.
  if (group.some((o, i) => widths[i] < o.width - EPS && (widths[i] < LEAST[o.kind] - EPS || (o.kind === "door" ? o.garage : o.bay)))) return null;
  const edge = Math.min(GAP, Math.max(0, (span - widths.reduce((a, b) => a + b, 0) - between) / 2));
  const at = group.map((o, i) => o.offset + (o.width - widths[i]) / 2);
  let least = from + edge;
  for (let i = 0; i < at.length; i++) {
    at[i] = Math.max(at[i], least);
    least = at[i] + widths[i] + GAP;
  }
  let most = to - edge;
  for (let i = at.length - 1; i >= 0; i--) {
    at[i] = Math.min(at[i], most - widths[i]);
    most = at[i] - GAP;
  }
  return group.map((o, i) => ({ ...o, offset: roundToPrecision(at[i]), width: roundToPrecision(widths[i]) }));
}
