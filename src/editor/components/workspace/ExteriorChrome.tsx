"use client";

import { useEffect, useState } from "react";
import { ELEMENT_LIMITS } from "@/domain/exterior/catalog";
import { Button } from "@/components/ui/controls";
import { RedoIcon, SunIcon, UndoIcon } from "@/components/ui/icons";
import { showMark3d, turn3d } from "../../rendering/three/registry";
import type { Sketch } from "../../rendering/three/viewer";
import { assistant, editor, useAssistantState, useDocumentState, useSessionState } from "../../state/editor";
import { outsideWall } from "../../state/outside";
import type { CameraMode } from "../../state/stores";
import { aim, set3d } from "../present/actions";
import { setDrawing, setSketch, useDrawing, useSketch } from "./drawOnHouse";
import { commitPart } from "./outsideParts";
import { ADD_NAME, fixAndPlace, isGardenKind, placeForMe, stopPlacing, usePlacing } from "./placing";

const VIEWS: ReadonlyArray<{ id: CameraMode; label: string }> = [
  { id: "front", label: "Front" },
  { id: "back", label: "Back" },
  { id: "aerial", label: "Above" },
];

/** Under the house in Outside: walk round it, look from the front, back or above, and see it by day or in the evening. */
export function OutsideViews() {
  const evening = useSessionState((s) => s.view3d.lighting === "evening");
  return (
    <div className="outside-views floating" data-chrome="bottom" role="toolbar" aria-label="View">
      <button type="button" className="icon-btn" aria-label="Turn left" data-tooltip="Turn left" data-tooltip-side="top" onClick={() => turn3d(-1)} data-testid="outside-turn-left">
        <UndoIcon width={18} height={18} />
      </button>
      {VIEWS.map((v) => (
        <button key={v.id} type="button" onClick={() => aim(v.id)} data-testid={`exterior-view-${v.id}`}>
          {v.label}
        </button>
      ))}
      <button type="button" className="icon-btn" aria-label="Turn right" data-tooltip="Turn right" data-tooltip-side="top" onClick={() => turn3d(1)} data-testid="outside-turn-right">
        <RedoIcon width={18} height={18} />
      </button>
      <span className="dock-divider" aria-hidden />
      <button type="button" className={`icon-btn${evening ? " is-active" : ""}`} aria-pressed={evening} aria-label="Evening light" data-tooltip="Evening light" data-tooltip-side="top" onClick={() => set3d({ lighting: evening ? "midday" : "evening" })} data-testid="exterior-evening">
        <SunIcon width={18} height={18} />
      </button>
    </div>
  );
}

/** Over the house while something is being put on it: what to do next, why it won't go there, and the way out. */
export function PlacingNote() {
  const { placing, problem, blocked } = usePlacing();
  const drawing = useDrawing();
  const sketch = useSketch();
  // Leaving Outside puts down whatever was in hand.
  useEffect(
    () => () => {
      stopPlacing();
      setDrawing(false);
    },
    [],
  );
  if (blocked) {
    return (
      <div className="placing-note floating" data-chrome="top" role="status" data-testid="placing-note">
        <p>{blocked.why}</p>
        {blocked.fix && (
          <Button variant="primary" onClick={fixAndPlace} data-testid="placing-fix">
            {blocked.fix.label}
          </Button>
        )}
        <Button onClick={stopPlacing} data-testid="placing-cancel">
          {blocked.fix ? "Not now" : "Close"}
        </Button>
      </div>
    );
  }
  if (placing) {
    const name = ADD_NAME[placing];
    return (
      <div className={`placing-note floating${problem ? " is-problem" : ""}`} data-chrome="top" role="status" data-testid="placing-note">
        <p>{problem ?? (isGardenKind(placing) ? `Click in the garden to put the ${name} there.` : `Click a green wall to put the ${name} there.`)}</p>
        <Button onClick={placeForMe} data-testid="place-for-me">
          Choose a spot for me
        </Button>
        <Button variant="ghost" onClick={stopPlacing} data-testid="placing-cancel">
          Cancel
        </Button>
      </div>
    );
  }
  if (drawing && !sketch) {
    return (
      <div className="placing-note floating" data-chrome="top" role="status" data-testid="placing-note">
        <p>Drag a box on a wall, then choose what goes in it.</p>
        <Button variant="ghost" onClick={() => setDrawing(false)} data-testid="placing-cancel">
          Cancel
        </Button>
      </div>
    );
  }
  return null;
}

const metres = (v: number) => `${v.toFixed(1)} m`;

/**
 * What goes in a rectangle drawn on a wall: a window of exactly that size,
 * a door standing on the floor, a porch, chimney or balcony as wide as it, or a
 * request to the assistant about that spot.
 */
export function SketchMenu() {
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
