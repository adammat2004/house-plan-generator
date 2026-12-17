"use client";

import { useRef, useState } from "react";
import { ELEMENT_LIMITS } from "@/domain/exterior/catalog";
import { endPartPreview, previewPart } from "../../rendering/three/registry";
import { ELEMENT_LABEL } from "@/domain/exterior/catalog";
import type { ElementKind } from "@/domain/plan/types";
import { editor, useSessionState } from "../../state/editor";
import { aim, set3d } from "../present/actions";
import { setPresentTab, usePresentTab, type PresentTab } from "../present/presentTabs";
import type { CameraMode } from "../../state/stores";
import { addToOutside } from "./ExteriorPanel";
import { commitPart } from "./outsideParts";

type Carry = { kind: ElementKind; x: number; y: number; moving: boolean; over: ReturnType<typeof previewPart> };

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

/**
 * Along the bottom of Exterior: drag a porch, chimney or dormer onto the
 * house, where a see-through block shows where it'll go (red where it
 * won't fit); or click one to add it to the picked wall, or the best wall
 * for it.
 */
export function AddToOutside() {
  const tab = usePresentTab();
  const readOnly = useSessionState((s) => s.readOnly);
  const [problem, setProblem] = useState<string | null>(null);
  const [carrying, setCarrying] = useState<ElementKind | null>(null);
  const carry = useRef<Carry | null>(null);
  /** Set when a drag ends, so the click that follows doesn't add a second one. */
  const dropped = useRef(false);
  if (tab !== "3d" || readOnly) return null;
  const say = (why: string | null) => {
    setProblem(why);
    if (why) editor.notify("info", why);
  };
  const finish = (drop: boolean) => {
    const c = carry.current;
    carry.current = null;
    setCarrying(null);
    endPartPreview();
    if (!c?.moving) return;
    dropped.current = true;
    if (!drop) return;
    if (!c.over) return setProblem(null);
    say(c.over.problem ?? commitPart({ kind: "add", element: c.kind, width: ELEMENT_LIMITS[c.kind].width.default, spot: c.over.spot }));
  };
  return (
    <div className="add-outside floating" data-chrome="bottom" data-testid="add-outside">
      <div className="add-outside-text">
        <strong>Add to the outside</strong>
        <span>{carrying ? (problem ?? "Let go over a wall to put it there") : (problem ?? "Drag one onto the house, or click to add it")}</span>
      </div>
      <div className="add-outside-parts">
        {PARTS.map((p) => (
          <button
            key={p.kind}
            type="button"
            className={`add-part${carrying === p.kind ? " is-carried" : ""}`}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              carry.current = { kind: p.kind, x: e.clientX, y: e.clientY, moving: false, over: null };
            }}
            onPointerMove={(e) => {
              const c = carry.current;
              if (!c || (!c.moving && Math.hypot(e.clientX - c.x, e.clientY - c.y) < 6)) return;
              if (!c.moving) setCarrying(c.kind);
              c.moving = true;
              c.over = previewPart(c.kind, e.clientX, e.clientY);
              setProblem(c.over?.problem ?? null);
            }}
            onPointerUp={() => finish(true)}
            onPointerCancel={() => finish(false)}
            onClick={() => {
              if (dropped.current) {
                dropped.current = false;
                return;
              }
              say(addToOutside(p.kind));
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
