"use client";

import { useEffect, useRef, useState } from "react";
import { ELEMENT_LABEL, ELEMENT_LIMITS, GROUND_KINDS, GROUND_LABEL } from "@/domain/exterior/catalog";
import type { GroundKind } from "@/domain/plan/types";
import { LIMITS } from "@/domain/plan/defaults";
import { endPartPreview, previewPart, showMark3d } from "../../rendering/three/registry";
import { isOpeningKind, OPENING_SIZE, type PartKind } from "../../rendering/three/elementPlacement";
import type { Sketch } from "../../rendering/three/viewer";
import { assistant, editor, editorStores, useAssistantState, useDocumentState, useSessionState } from "../../state/editor";
import { outsideWall } from "../../state/outside";
import { aim, set3d } from "../present/actions";
import { setPresentTab, usePresentTab, type PresentTab } from "../present/presentTabs";
import type { CameraMode } from "../../state/stores";
import { addToOutside } from "./ExteriorPanel";
import { addExtensionOutside, addGroundOutside, addOpeningOutside, addStorey, commitPart, removeStorey } from "./outsideParts";
import { UndoRedo } from "../shell/CanvasControls";
import { setDrawing, setSketch, useDrawing, useSketch } from "./drawOnHouse";

/** What the bar can put on the house: a door, window or feature, a whole extension, or something in the garden. */
type BarKind = PartKind | GroundKind | "extension";
const isGround = (kind: BarKind): kind is GroundKind => (GROUND_KINDS as readonly string[]).includes(kind);
type Carry = { kind: BarKind; x: number; y: number; moving: boolean; over: ReturnType<typeof previewPart> };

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
  const readOnly = useSessionState((s) => s.readOnly);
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
      ) : readOnly ? (
        <span />
      ) : (
        // Over the 3D model these are in the bar along the bottom.
        <div className="pill-group floating" role="toolbar" aria-label="History">
          <UndoRedo outside />
        </div>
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

type Part = { kind: BarKind; label: string; where: string; icon: string };

const PARTS: ReadonlyArray<Part> = [
  { kind: "extension", label: "Extension", where: "A room out from any wall", icon: "M3 22V9l8-5 8 5v13zM19 13h12v9H19" },
  { kind: "window", label: "Window", where: "Any wall, any floor", icon: "M8 4h18v18H8zM17 4v18M8 13h18" },
  { kind: "door", label: "Door", where: "Any wall", icon: "M10 24V3h14v21M21 14h.5M5 24h24" },
  { kind: "porch", label: ELEMENT_LABEL.porch, where: "Over a door, ground floor", icon: "M6 13 17 4l11 9M9 13v11M25 13v11" },
  { kind: "chimney", label: ELEMENT_LABEL.chimney, where: "Against an outside wall", icon: "M3 22 17 10l14 12M22 14V5h5v13" },
  { kind: "dormer", label: ELEMENT_LABEL.dormer, where: "In a pitched roof", icon: "M2 24 17 6l15 18M11 20v-6l6-5 6 5v6z" },
  { kind: "balcony", label: ELEMENT_LABEL.balcony, where: "On an upper floor", icon: "M10 14V3h14v11M17 3v11M4 14h26v9H4zM10 14v9M17 14v9M24 14v9" },
  { kind: "patio", label: GROUND_LABEL.patio, where: "Anywhere in the garden", icon: "M9 6h22l-6 14H3zM20 6l-6 14M6 13h22" },
  { kind: "driveway", label: GROUND_LABEL.driveway, where: "From the street", icon: "M12 4h10l7 18H5zM17 7v3M17 13v3M17 19v2" },
  { kind: "garage", label: GROUND_LABEL.garage, where: "Beside the house", icon: "M4 22V11l13-7 13 7v11zM9 22v-8h16v8M9 18h16" },
];

/** Adds one by click: an extension, door or window on the picked wall, a porch, chimney, dormer or balcony where it fits best, a patio, driveway or garage where one usually goes. */
function addByClick(kind: BarKind): string | null {
  if (isGround(kind)) return addGroundOutside(kind);
  if (kind !== "extension" && !isOpeningKind(kind)) return addToOutside(kind);
  const plan = editor.current();
  const s = editorStores.session.getState().selection;
  const wallId =
    s?.kind === "wall"
      ? s.id
      : s?.kind === "element"
        ? (plan.levels.flatMap((l) => Object.values(l.elements ?? {})).find((e) => e.id === s.id)?.wallId ?? null)
        : s?.kind === "opening"
          ? (plan.levels.flatMap((l) => Object.values(l.openings)).find((o) => o.id === s.id)?.wallId ?? null)
          : null;
  if (kind === "extension") return addExtensionOutside(wallId);
  return addOpeningOutside(kind, wallId && plan.levels.some((l) => l.walls[wallId]?.role === "external") ? wallId : null);
}

/**
 * Along the bottom of Exterior: how many storeys, then extensions, doors, windows,
 * porches, chimneys, dormers, balconies, patios, driveways and garages to
 * drag onto the house or into the garden (a see-through
 * block shows where each will go, red where it won't fit) or click to add,
 * and a pen to draw where something should go.
 */
export function AddToOutside() {
  const tab = usePresentTab();
  const readOnly = useSessionState((s) => s.readOnly);
  const storeys = useDocumentState((s) => s.history.present.levels.length);
  const drawing = useDrawing();
  const [problem, setProblem] = useState<string | null>(null);
  const [carrying, setCarrying] = useState<BarKind | null>(null);
  const carry = useRef<Carry | null>(null);
  /** Set when a drag ends, so the click that follows doesn't add a second one. */
  const dropped = useRef(false);
  useEffect(() => () => setDrawing(false), []);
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
    if (c.over.problem) return say(c.over.problem);
    if (c.over.ground) return say(commitPart({ kind: "addGround", ground: c.over.ground }));
    const spot = c.over.spot;
    if (!spot || isGround(c.kind)) return;
    if (c.kind === "extension") return say(commitPart({ kind: "addExtension", width: c.over.width!, spot }));
    say(isOpeningKind(c.kind) ? commitPart({ kind: "addOpening", opening: c.kind, size: OPENING_SIZE[c.kind], spot }) : commitPart({ kind: "add", element: c.kind, width: ELEMENT_LIMITS[c.kind].width.default, spot }));
  };
  const hint = drawing
    ? "Drag a box on a wall where you want something, then pick what goes there"
    : carrying
      ? (problem ?? (isGround(carrying) ? "Let go in the garden to put it there" : "Let go over a wall to put it there"))
      : (problem ?? "Drag onto the house or garden, click to add, or draw where you want something");
  return (
    <div className="add-outside floating" data-chrome="bottom" data-testid="add-outside">
      <div className="add-outside-head">
        <p className="add-outside-text">
          <strong>Build on the outside</strong> <span>{hint}</span>
        </p>
        <div className="add-outside-history" role="toolbar" aria-label="History">
          <UndoRedo outside />
        </div>
      </div>
      <div className="add-outside-row">
        <div className="storeys" role="group" aria-label="Storeys" data-testid="storeys">
          <span className="storeys-label">Storeys</span>
          <div className="storeys-stepper">
            <button type="button" aria-label="Take the top storey off" disabled={storeys < 2} onClick={() => say(removeStorey())} data-testid="storey-remove">
              −
            </button>
            <output aria-live="polite" data-testid="storey-count">
              {storeys}
            </output>
            <button type="button" aria-label="Add a storey" disabled={storeys >= LIMITS.maxLevels} onClick={() => say(addStorey())} data-testid="storey-add">
              +
            </button>
          </div>
        </div>
        <div className="add-outside-parts">
          <div className="add-parts-grid">
            {PARTS.map((p) => (
              <button
                key={p.kind}
                type="button"
                className={`add-part${carrying === p.kind ? " is-carried" : ""}`}
                title={p.where}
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
                  say(addByClick(p.kind));
                }}
                data-testid={`add-outside-${p.kind}`}
              >
                <svg width="34" height="26" viewBox="0 0 34 26" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden>
                  <path d={p.icon} />
                </svg>
                <span>
                  <strong>{p.label}</strong>
                  <small>{p.where}</small>
                </span>
              </button>
            ))}
          </div>
        </div>
        <button
          type="button"
          className={`add-part draw-part${drawing ? " is-active" : ""}`}
          aria-pressed={drawing}
          onClick={() => {
            setProblem(null);
            setDrawing(!drawing);
          }}
          data-testid="draw-on-house"
        >
          <svg width="34" height="26" viewBox="0 0 34 26" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden>
            <path d="M6 20 21 5l4 4L10 24H6zM18 8l4 4" />
          </svg>
          <span>
            <strong>{drawing ? "Drawing" : "Draw"}</strong>
            <small>{drawing ? "Click to stop" : "Mark a spot on a wall"}</small>
          </span>
        </button>
      </div>
      <SketchMenu />
    </div>
  );
}

const metres = (v: number) => `${v.toFixed(1)} m`;

/**
 * What goes in a rectangle drawn on a wall: a window of exactly that size,
 * a door standing on the floor, a porch, chimney or balcony as wide as it, or a
 * request to the assistant about that spot.
 */
function SketchMenu() {
  const sketch = useSketch();
  useEffect(() => {
    if (!sketch) return showMark3d(null);
    // Esc lets the rectangle go.
    const key = (e: KeyboardEvent) => e.key === "Escape" && setSketch(null);
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [sketch]);
  // A fresh menu for each box, so a half-typed request doesn't carry over.
  return sketch ? <SketchChoices key={`${sketch.wallId}:${sketch.from}:${sketch.to}:${sketch.bottom}:${sketch.top}`} sketch={sketch} /> : null;
}

function SketchChoices({ sketch }: { sketch: Sketch }) {
  const plan = useDocumentState((s) => s.history.present);
  const available = useAssistantState((s) => s.available);
  const [ask, setAsk] = useState("");
  const wall = outsideWall(plan, sketch.wallId);
  const index = plan.levels.findIndex((l) => l.id === sketch.levelId);
  const ground = index === 0;
  const width = sketch.to - sketch.from;
  const height = sketch.top - sketch.bottom;
  const doorHeight = Math.max(sketch.top, 1.9);
  const done = (why: string | null) => {
    if (why) return editor.notify("info", why);
    setSketch(null);
  };
  const spot = { wallId: sketch.wallId, offset: sketch.from };
  const element = (kind: "porch" | "chimney" | "balcony") => {
    const limits = ELEMENT_LIMITS[kind].width;
    const w = Math.min(Math.max(width, limits.min), limits.max);
    return commitPart({ kind: "add", element: kind, width: w, spot: { wallId: sketch.wallId, offset: Math.max(0, sketch.from + (width - w) / 2) } });
  };
  const where = wall ? `${wall.name}${wall.floorLabel ? `, ${wall.floorLabel.toLowerCase()}` : ""}` : "This wall";
  const send = () => {
    const text = ask.trim();
    if (!text) return;
    const marked = { wallId: sketch.wallId, label: where, fromM: sketch.from, toM: sketch.to, bottomM: sketch.bottom, topM: sketch.top };
    editor.select({ kind: "wall", id: sketch.wallId });
    void assistant.ask(`${text} (in the area I marked on the ${where.toLowerCase()})`, { marked });
    setSketch(null);
  };
  // Beside where the drag ended, kept on the page.
  const left = Math.min(Math.max(sketch.screen.x + 12, 12), (typeof window === "undefined" ? 1200 : window.innerWidth) - 292);
  const top = Math.min(Math.max(sketch.screen.y - 40, 12), (typeof window === "undefined" ? 800 : window.innerHeight) - 330);
  return (
    <div className="sketch-menu floating" style={{ left, top }} role="dialog" aria-label="What goes here" data-testid="sketch-menu">
      <header>
        <strong>What goes here?</strong>
        <span>
          {where} · {metres(width)} × {metres(height)}
        </span>
      </header>
      <div className="sketch-options">
        <button type="button" onClick={() => done(commitPart({ kind: "addOpening", opening: "window", size: { width, height, sill: sketch.bottom }, spot }))} data-testid="sketch-window">
          Window <small>{metres(width)} × {metres(height)}</small>
        </button>
        <button type="button" onClick={() => done(commitPart({ kind: "addOpening", opening: "door", size: { width, height: doorHeight, sill: 0 }, spot }))} data-testid="sketch-door">
          Door <small>{metres(width)} × {metres(doorHeight)}, from the floor</small>
        </button>
        {ground && (
          <>
            <button type="button" onClick={() => done(element("porch"))} data-testid="sketch-porch">
              Porch <small>as wide as the box</small>
            </button>
            <button type="button" onClick={() => done(element("chimney"))} data-testid="sketch-chimney">
              Chimney <small>as wide as the box</small>
            </button>
          </>
        )}
        {index > 0 && (
          <button type="button" onClick={() => done(element("balcony"))} data-testid="sketch-balcony">
            Balcony <small>as wide as the box</small>
          </button>
        )}
      </div>
      {available !== "no" && (
        <form
          className="sketch-ask"
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
        >
          <input value={ask} onChange={(e) => setAsk(e.target.value)} placeholder="Or ask the AI: a bay window here…" maxLength={400} aria-label="Ask the AI about this spot" data-testid="sketch-ask" />
          <button type="submit" className="btn btn-primary" disabled={!ask.trim()}>
            Ask
          </button>
        </form>
      )}
      <button type="button" className="sketch-cancel" onClick={() => setSketch(null)} data-testid="sketch-cancel">
        Cancel
      </button>
    </div>
  );
}
