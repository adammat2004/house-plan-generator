"use client";

import { useState } from "react";
import { ELEMENT_LABEL } from "@/domain/exterior/catalog";
import type { ElementKind } from "@/domain/plan/types";
import { editor, useSessionState } from "../../state/editor";
import { aim, set3d } from "../present/actions";
import { setPresentTab, usePresentTab, type PresentTab } from "../present/presentTabs";
import type { CameraMode } from "../../state/stores";
import { addToOutside } from "./ExteriorPanel";

const VIEWS: ReadonlyArray<{ id: CameraMode; label: string }> = [
  { id: "front", label: "Front" },
  { id: "back", label: "Back" },
  { id: "side", label: "Side" },
  { id: "aerial", label: "Aerial" },
  { id: "orbit", label: "Orbit" },
];

const SHOWS: ReadonlyArray<{ id: PresentTab; label: string }> = [
  { id: "3d", label: "3D" },
  { id: "gallery", label: "Photos" },
  { id: "elevations", label: "Drawings" },
];

/** Over the house in Exterior: which side to look at, day or evening, and the 3D model, photos or drawings. */
export function ExteriorBar() {
  const camera = useSessionState((s) => s.view3d.camera);
  const lighting = useSessionState((s) => s.view3d.lighting);
  const tab = usePresentTab();
  return (
    <div className="exterior-bar" data-chrome="top">
      {tab === "3d" ? (
        <div className="pill-group floating" role="group" aria-label="View">
          {VIEWS.map((v) => (
            <button key={v.id} type="button" className={camera === v.id ? "is-active" : undefined} aria-pressed={camera === v.id} onClick={() => aim(v.id)} data-testid={`exterior-view-${v.id}`}>
              {v.label}
            </button>
          ))}
        </div>
      ) : (
        <span />
      )}
      <div className="exterior-bar-end">
        {tab === "3d" && (
          <div className="pill-group floating" role="group" aria-label="Light">
            <button type="button" className={lighting !== "evening" ? "is-active" : undefined} aria-pressed={lighting !== "evening"} onClick={() => set3d({ lighting: "midday" })}>
              Day
            </button>
            <button type="button" className={lighting === "evening" ? "is-active" : undefined} aria-pressed={lighting === "evening"} onClick={() => set3d({ lighting: "evening" })} data-testid="exterior-evening">
              Evening
            </button>
          </div>
        )}
        <div className="pill-group floating" role="tablist" aria-label="Show">
          {SHOWS.map((v) => (
            <button key={v.id} type="button" role="tab" aria-selected={tab === v.id} className={tab === v.id ? "is-active" : undefined} onClick={() => setPresentTab(v.id)} data-testid={`exterior-show-${v.id}`}>
              {v.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

const PARTS: ReadonlyArray<{ kind: ElementKind; where: string; icon: string }> = [
  { kind: "porch", where: "Over a door, ground floor", icon: "M6 13 17 4l11 9M9 13v11M25 13v11" },
  { kind: "chimney", where: "Against an outside wall", icon: "M3 22 17 10l14 12M22 14V5h5v13" },
  { kind: "dormer", where: "In a pitched roof", icon: "M2 24 17 6l15 18M11 20v-6l6-5 6 5v6z" },
];

/** Along the bottom of Exterior: add a porch, chimney or dormer to the picked wall, or the best wall for it. */
export function AddToOutside() {
  const tab = usePresentTab();
  const readOnly = useSessionState((s) => s.readOnly);
  const [problem, setProblem] = useState<string | null>(null);
  if (tab !== "3d" || readOnly) return null;
  return (
    <div className="add-outside floating" data-chrome="bottom" data-testid="add-outside">
      <div className="add-outside-text">
        <strong>Add to the outside</strong>
        <span>{problem ?? "Goes on the wall you've picked, or the best one for it"}</span>
      </div>
      <div className="add-outside-parts">
        {PARTS.map((p) => (
          <button
            key={p.kind}
            type="button"
            className="add-part"
            onClick={() => {
              const why = addToOutside(p.kind);
              setProblem(why);
              if (why) editor.notify("info", why);
            }}
            data-testid={`add-outside-${p.kind}`}
          >
            <svg width="34" height="26" viewBox="0 0 34 26" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden>
              <path d={p.icon} />
            </svg>
            <span>
              <strong>{ELEMENT_LABEL[p.kind]}</strong>
              <small>{p.where}</small>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
