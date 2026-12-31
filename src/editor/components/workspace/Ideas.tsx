"use client";

import { useState, type ComponentType, type SVGProps } from "react";
import type { Idea, IdeaIcon } from "@/domain/agent/ideas";
import { ArrowRightIcon, BathIcon, BedIcon, CubeIcon, DeskIcon, DoorIcon, HouseMark, LayersIcon, LeafIcon, OutbuildingIcon, RefreshIcon, RoomIcon, SofaIcon, SparkleIcon, StairsIcon, SunIcon, WindowIcon } from "@/components/ui/icons";

const ICON: Record<IdeaIcon, ComponentType<SVGProps<SVGSVGElement>>> = {
  room: RoomIcon,
  bed: BedIcon,
  bath: BathIcon,
  desk: DeskIcon,
  sofa: SofaIcon,
  sun: SunIcon,
  garden: LeafIcon,
  stairs: StairsIcon,
  door: DoorIcon,
  window: WindowIcon,
  house: HouseMark,
  paint: LayersIcon,
  car: OutbuildingIcon,
  storage: CubeIcon,
};

/** What an idea needs to be shown and sent; the quick chat's have no tool behind them. */
export type ShownIdea = Pick<Idea, "id" | "icon" | "title" | "why" | "ask"> & Partial<Pick<Idea, "place" | "picked">>;

/** How many show before the first message, and under a reply. */
const AT_FIRST = 4;
const AFTER = 3;
/** While the style questions are up. */
const FEW = 2;

/** How an empty chat opens: a mark, a line, and what's in it. */
export function Welcome({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="ideas-welcome">
      <span className="ideas-mark" aria-hidden="true">
        <SparkleIcon width={22} height={22} />
      </span>
      <h3>{title}</h3>
      {children}
    </div>
  );
}

/**
 * Things to ask for, each sent as it's picked. Before the first message
 * they're cards that say why each suits the house; under a reply, a short
 * list of what could come next. "More ideas" goes on to the next few and
 * comes round again.
 */
export function Ideas({ ideas, looking = false, busy, after = false, few = false, onPick }: { ideas: ShownIdea[]; looking?: boolean; busy: boolean; after?: boolean; few?: boolean; onPick: (idea: ShownIdea) => void }) {
  const [page, setPage] = useState(0);
  const size = few ? FEW : after ? AFTER : AT_FIRST;
  const pages = Math.max(1, Math.ceil(ideas.length / size));
  const from = (page % pages) * size;
  const shown = ideas.slice(from, from + size);
  const waiting = looking && page < pages ? size - shown.length : 0;
  if (!shown.length && !waiting) return null;
  return (
    <section className={`ideas${after ? " is-after" : ""}`} aria-label={after ? "What to do next" : "Ideas"} aria-busy={waiting > 0} data-testid="chat-ideas">
      {after && <h3>What next?</h3>}
      <ul>
        {shown.map((idea) => {
          const Icon = ICON[idea.icon];
          return (
            <li key={idea.id}>
              <button type="button" className="idea" disabled={busy} onClick={() => onPick(idea)} data-testid="idea">
                <span className="idea-icon" aria-hidden="true">
                  <Icon width={18} height={18} />
                </span>
                <span className="idea-words">
                  <strong>{idea.title}</strong>
                  {!after && <span>{idea.why}</span>}
                </span>
                <ArrowRightIcon className="idea-go" width={16} height={16} aria-hidden="true" />
              </button>
            </li>
          );
        })}
        {/* Only the first few are waited for; later ones just join the end. */}
        {Array.from({ length: waiting }, (_, i) => (
          <li key={`waiting-${i}`} className="idea is-waiting" aria-hidden="true">
            <span className="idea-icon" />
            <span className="idea-words" />
          </li>
        ))}
      </ul>
      {pages > 1 && (
        <button type="button" className="ideas-more" onClick={() => setPage((page + 1) % pages)} data-testid="more-ideas">
          <RefreshIcon width={14} height={14} /> More ideas
        </button>
      )}
    </section>
  );
}
