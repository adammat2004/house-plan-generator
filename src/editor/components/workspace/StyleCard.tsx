"use client";

import { useSyncExternalStore } from "react";
import { roomsWithSpace, SPACE_LABEL, SPACES, tasteOf, withSpace, type Space } from "@/domain/design/taste";
import { INTERIOR_STYLE_LABEL, INTERIOR_STYLES, type InteriorStyle } from "@/domain/project/schema";
import { editor, useProjectState } from "../../state/editor";
import { modelFurnitureColour } from "../../rendering/scene/style";
import { picksOf } from "../designer/BriefPanel";

/**
 * Two quick questions about what someone likes: how rooms should feel, then
 * open plan or separate rooms. One shows at a time, each answer takes effect
 * at once, and either can be skipped. Afterwards a line says what they chose,
 * with Change. The answers are the house's own interior style and one of its
 * brief's preferences (domain/design/taste.ts); only "leave it" is kept here,
 * per house, in this browser.
 */

type Question = "style" | "space";
const KEY = "homedesign.style.skipped";
const listeners = new Set<() => void>();
/** Questions reopened with Change, until they're answered or skipped again. */
let reopened: { projectId: string; question: Question } | null = null;
let version = 0;

const changed = () => {
  version++;
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

function readSkipped(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(value) ? value.filter((v) => typeof v === "string") : [];
  } catch {
    return [];
  }
}
/** For a browser that refuses storage: skipped until the page closes. */
const skippedHere = new Set<string>();
function skip(entry: string) {
  skippedHere.add(entry);
  try {
    localStorage.setItem(KEY, JSON.stringify([...readSkipped().filter((e) => e !== entry), entry].slice(-200)));
  } catch {
    // It stays skipped until the page closes.
  }
}

/** The question to ask now, if there is one, and what's been answered. */
export function useStyleQuestions() {
  useSyncExternalStore(subscribe, () => version, () => 0);
  const projectId = useProjectState((p) => p.id);
  const brief = useProjectState((p) => p.brief);
  const appearance = useProjectState((p) => p.appearance);
  const taste = tasteOf(brief, appearance);
  const skipped = (q: Question) => skippedHere.has(`${projectId}:${q}`) || readSkipped().includes(`${projectId}:${q}`);
  const open = reopened?.projectId === projectId ? reopened.question : null;
  const asking: Question | null = open ?? (!taste.style && !skipped("style") ? "style" : !taste.space && !skipped("space") ? "space" : null);
  return { projectId, taste, asking };
}

/** Moves on: after the style reopened with Change comes the space, then nothing. */
const next = (projectId: string, question: Question) => {
  reopened = reopened && question === "style" ? { projectId, question: "space" } : null;
  changed();
};

export function StyleCard({ beforePlan }: { beforePlan: boolean }) {
  const { projectId, taste, asking } = useStyleQuestions();
  const brief = useProjectState((p) => p.brief);
  const interior = useProjectState((p) => p.appearance?.interiorStyle);
  if (!asking) {
    const said = [taste.style && INTERIOR_STYLE_LABEL[taste.style], taste.space && SPACE_LABEL[taste.space]].filter(Boolean).join(" · ");
    return (
      <p className="taste-said" data-testid="taste-said">
        <span>{said ? `You like: ${said}` : "Tell me what you like"}</span>
        <button
          type="button"
          onClick={() => {
            reopened = { projectId, question: "style" };
            changed();
          }}
          data-testid="style-change"
        >
          {said ? "Change" : "Choose a style"}
        </button>
      </p>
    );
  }
  const answerStyle = (style: InteriorStyle) => {
    editor.setAppearance({ interiorStyle: style });
    next(projectId, "style");
  };
  const answerSpace = (space: Space) => {
    // With a plan, the walls stay where they are: it shapes the ideas and the next layouts.
    editor.setBrief(beforePlan ? roomsWithSpace(brief, picksOf(brief), space) : withSpace(brief, space));
    next(projectId, "space");
  };
  const leave = () => {
    skip(`${projectId}:${asking}`);
    next(projectId, asking);
  };
  return (
    <section className="taste-card" aria-labelledby="style-question" data-testid="taste-card">
      <header>
        <h3 id="style-question">{asking === "style" ? "How should your rooms feel?" : "Open plan, or separate rooms?"}</h3>
        <button type="button" className="taste-skip" onClick={leave} data-testid="taste-skip">
          Skip
        </button>
      </header>
      {asking === "style" ? (
        <ul className="taste-options">
          {INTERIOR_STYLES.map((s) => (
            <li key={s}>
              <button type="button" className="taste-option" aria-pressed={s === interior} onClick={() => answerStyle(s)} data-testid={`style-${s}`}>
                <StyleSwatch style={s} />
                {INTERIOR_STYLE_LABEL[s]}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <ul className="taste-options">
          {SPACES.map((s) => (
            <li key={s}>
              <button type="button" className="taste-option is-space" aria-pressed={s === taste.space} onClick={() => answerSpace(s)} data-testid={`space-${s}`}>
                <SpaceDrawing space={s} />
                <strong>{SPACE_LABEL[s]}</strong>
                <span>{s === "open" ? "Cook, eat and sit in one big space" : "A door on each, and quiet when you want it"}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** A style's own furniture colours, as the rooms will have them. */
export function StyleSwatch({ style }: { style: InteriorStyle }) {
  return (
    <span className="taste-swatch" aria-hidden="true">
      {["cabinet", "fabric", "rug", "wood"].map((part) => (
        <span key={part} style={{ background: modelFurnitureColour(style, part) }} />
      ))}
    </span>
  );
}

/** A little plan: one big room, or three. */
function SpaceDrawing({ space }: { space: Space }) {
  return (
    <svg viewBox="0 0 64 36" width="64" height="36" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <rect x="1" y="1" width="62" height="34" rx="2" />
      {space === "separate" ? <path d="M27 1v20M27 29v6M27 18h14M50 18h13" /> : <path d="M9 9h14M9 9v8M38 27h16M42 12h8" />}
    </svg>
  );
}
