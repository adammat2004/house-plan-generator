import type { ExteriorElement, Opening, PlanDocument } from "../plan/types";
import { ELEMENT_LABEL } from "./catalog";

/** What the plan's extensions stand in front of: put away while they're there, back when they go. */
const elementsBehind = (plan: PlanDocument) => plan.levels.flatMap((l) => Object.values(l.extensions ?? {}).flatMap((x) => x.covered?.elements ?? []));

/** "a porch", "2 windows": each kind of thing with how many, in words. */
export function countedParts(parts: ReadonlyArray<ExteriorElement | Opening>): string[] {
  const counts = new Map<string, number>();
  for (const p of parts) {
    const word = p.kind === "door" || p.kind === "window" ? p.kind : ELEMENT_LABEL[p.kind].toLowerCase();
    counts.set(word, (counts.get(word) ?? 0) + 1);
  }
  return [...counts].map(([word, n]) => (n === 1 ? `a ${word}` : `${n} ${word === "porch" ? "porches" : `${word}s`}`));
}

/** "a", "a and b", "a, b and c". */
export const inWords = (items: readonly string[]) => (items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);

/** What a change put behind an extension that wasn't behind one before, as a sentence; null when no porch, chimney or dormer went. */
export function newlyHidden(before: PlanDocument, after: PlanDocument): string | null {
  const was = new Set(elementsBehind(before).map((e) => e.id));
  const hidden = elementsBehind(after).filter((e) => !was.has(e.id));
  if (!hidden.length) return null;
  const one = hidden.length === 1;
  return `The extension hides ${inWords(countedParts(hidden))}. ${one ? "It comes" : "They come"} back if you move or remove the extension.`;
}
