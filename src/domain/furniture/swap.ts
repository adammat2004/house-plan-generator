import type { FurnitureChanges } from "../commands/types";
import type { Furniture, FurnitureKind } from "../plan/types";
import { FURNITURE_CATALOG } from "./catalog";
import { designById, designsFor, sizeIn, type FurnitureDesign } from "./designs";
import { backDirection } from "./geometry";

/** Swapping one design for another, and finding one from words. */

const near = (v: number) => Math.round(v * 1000) / 1000;

/**
 * What changes when a piece takes another design, or (null) goes back to its
 * style's usual one: it takes that design's size, and a piece with its back
 * to a wall keeps it there. A rug already sized to its room keeps its size.
 */
export function designChanges(item: Furniture, design: FurnitureDesign | null): FurnitureChanges {
  const changes: FurnitureChanges = { design: design?.id ?? null };
  if (item.kind === "rug") {
    const round = !!design && design.size[0] === design.size[1];
    const d = Math.min(item.width, item.depth);
    return round && item.width !== item.depth ? { ...changes, width: near(d), depth: near(d) } : changes;
  }
  const size = sizeIn(item.kind, design);
  const back = backDirection(item.rotation);
  const shift = FURNITURE_CATALOG[item.kind].placement === "wall" ? (item.depth - size.depth) / 2 : 0;
  return { ...changes, ...size, ...(shift ? { position: { x: near(item.position.x + back.x * shift), y: near(item.position.y + back.y * shift) } } : {}) };
}

const wordsOf = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !["the", "and", "with", "for"].includes(w));

/** The design of a kind that fits a description best ("tan leather", "round, black frame"); null when no word of it matches. */
export function designFromWords(kind: FurnitureKind, text: string): FurnitureDesign | null {
  const exact = designById(text.trim());
  const all = designsFor(kind);
  if (exact && all.includes(exact)) return exact;
  const wanted = wordsOf(text);
  let best: { design: FurnitureDesign; score: number } | null = null;
  for (const design of all) {
    const label = wordsOf(design.label);
    const suits = design.styles.length < 9 ? design.styles.flatMap((s) => s.split("_")) : [];
    const score = wanted.reduce((sum, w) => sum + (label.includes(w) ? 2 : label.some((l) => l.startsWith(w) || w.startsWith(l)) ? 1.5 : suits.some((s) => s === w) ? 1 : 0), 0) - label.length * 0.01;
    if (score > 0.5 && (!best || score > best.score)) best = { design, score };
  }
  return best?.design ?? null;
}

