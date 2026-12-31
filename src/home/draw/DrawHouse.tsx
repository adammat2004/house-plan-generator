"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CountStepper, NumberField, SegmentedControl } from "@/components/ui/controls";
import { ArrowRightIcon, CloseIcon, TrashIcon, UndoIcon } from "@/components/ui/icons";
import { useAreaText, useLengthText } from "@/components/units";
import { freeName } from "@/domain/brief/houseName";
import { cleanPicks, pickedBathrooms, pickedBedrooms, ROOM_PICK_GROUP_LABEL, ROOM_PICK_GROUPS, ROOM_PICK_SPECS, type RoomPick, type RoomPicks } from "@/domain/brief/rooms";
import { BRIEF_LIMITS, DEFAULT_BRIEF, withPicks } from "@/domain/brief/schema";
import type { EnvelopeSide } from "@/domain/geometry/envelope";
import { outlineFromText, roomsForArea, shellOf, type DrawnHouse } from "@/domain/project/fromOutline";
import { PICK_ROOM_TYPE, RoomTile } from "@/editor/components/designer/RoomTile";
import { newDocumentId, newIdPrefix } from "@/editor/state/ids";
import { browserLibrary } from "@/persistence/browserLibrary";
import { DRAFT_NAME } from "../drafts";
import { createDrawnProject, editorHref } from "../library";
import { DrawStage, type Drawing } from "./DrawStage";
import { areaOf, boxOf, finished, resized, STARTING_SHAPES, withLength } from "@/domain/geometry/outlineDrawing";
import type { FillAnswer } from "./fillJobs";
import { RoomPlanner } from "./planner";

/**
 * Draw your house: the outline by hand, corner by corner and at any angle,
 * then how many of each room. The rooms are laid out inside the outline as
 * they're picked, so nobody places one by hand, and "Build my house" opens
 * it with a few layouts to choose from.
 */
export function DrawHousePage() {
  const text = useSearchParams().get("outline");
  // Next keeps this page mounted after it opens the editor, so start afresh once a house is made or another outline is asked for.
  const [made, setMade] = useState(0);
  return <DrawHouse key={`${text ?? ""}-${made}`} start={text} onMade={() => setMade((n) => n + 1)} />;
}

const EMPTY: Drawing = { points: [], closed: false };
const GARDENS: ReadonlyArray<{ value: EnvelopeSide; label: string }> = [
  { value: "north", label: "Top" },
  { value: "east", label: "Right" },
  { value: "south", label: "Bottom" },
  { value: "west", label: "Left" },
];

/** Sides of the page, for messages that name sides of the compass: here the top is north. */
const onPage = (message: string) =>
  message.replace(/\b(north|south)(?:-(east|west))?\b|\b(east|west)\b/g, (_, ns?: string, ew?: string, only?: string) => {
    const word = { north: "top", south: "bottom", east: "right", west: "left" } as const;
    return [ns, ew, only].filter((w): w is keyof typeof word => !!w).map((w) => word[w]).join(" ");
  });

function DrawHouse({ start, onMade }: { start: string | null; onMade: () => void }) {
  const router = useRouter();
  const [drawing, setDrawing] = useState<Drawing>(() => {
    const ring = outlineFromText(start);
    return ring ? { points: ring, closed: true } : EMPTY;
  });
  const past = useRef<Drawing[]>([]);
  const [undoable, setUndoable] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [ownPicks, setOwnPicks] = useState<RoomPicks | null>(null);
  const [storeys, setStoreys] = useState<1 | 2>(1);
  const [garden, setGarden] = useState<EnvelopeSide>("north");
  const [floor, setFloor] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const areaText = useAreaText();
  const lengthText = useLengthText();

  useLayoutEffect(() => () => setBusy(false), []);

  /** Draws something else, keeping what was there for Undo. */
  const change = useCallback(
    (next: Drawing) => {
      past.current.push(drawing);
      setUndoable(past.current.length);
      setDrawing(next);
      setPicked(null);
      setError(null);
    },
    [drawing],
  );
  const undo = useCallback(() => {
    const before = past.current.pop();
    if (!before) return;
    setUndoable(past.current.length);
    setDrawing(before);
    setPicked(null);
  }, []);

  const outline = useMemo(() => (drawing.closed ? finished(drawing.points) : null), [drawing]);
  const checked = useMemo(() => {
    if (!outline) return null;
    const house: DrawnHouse = { outline, garden };
    const shell = shellOf(house, { id: "drawn" });
    return shell.ok ? { house, problem: null } : { house: null, problem: onPage(shell.message) };
  }, [outline, garden]);
  const house = checked?.house ?? null;

  const area = outline ? areaOf(outline) : 0;
  const picks = ownPicks ?? roomsForArea(area * storeys);
  const brief = useMemo(() => ({ ...withPicks(DEFAULT_BRIEF, picks), storeys }), [picks, storeys]);
  const briefKey = JSON.stringify(brief);

  // The rooms laid out in the outline, worked out again shortly after either changes.
  const [planner] = useState(() => new RoomPlanner());
  const [shown, setShown] = useState<{ house: DrawnHouse; key: string; answer: FillAnswer } | null>(null);
  useEffect(() => {
    if (!house || busy) return;
    const wait = setTimeout(() => {
      void planner.ask({ kind: "preview", house, brief: JSON.parse(briefKey) }).then((answer) => answer && setShown({ house, key: briefKey, answer }));
    }, 180);
    return () => clearTimeout(wait);
  }, [house, briefKey, planner, busy]);
  useEffect(() => () => planner.stop(), [planner]);
  const current = shown && shown.house === house ? shown : null;
  const answer = current?.answer ?? null;
  const plan = answer?.ok && "plan" in answer ? answer : null;
  const working = !!house && current?.key !== briefKey;
  const levels = plan?.plan.levels ?? [];
  const onFloor = Math.min(floor, Math.max(0, levels.length - 1));

  const build = async () => {
    if (!house || busy) return;
    setBusy(true);
    setError(null);
    try {
      const names = (await browserLibrary().list()).map((p) => p.name);
      const made = await planner.ask({ kind: "build", house, brief, ids: { id: newDocumentId(), idPrefix: newIdPrefix(), now: new Date().toISOString() }, name: freeName(DRAFT_NAME, names) });
      if (!made) return setBusy(false);
      if (!made.ok) throw new Error(made.message);
      if (!("project" in made)) throw new Error("The house couldn't be made.");
      router.push(editorHref(await createDrawnProject(made.project), "concepts"));
      onMade();
    } catch (e) {
      setBusy(false);
      setError((e as Error).message || "The house couldn't be made.");
    }
  };

  const count = drawing.points.length;
  const [title, hint] = !drawing.closed
    ? count === 0
      ? ["Click to place the first corner", "Go round the outside of your house, one corner at a time. Walls can run at any angle."]
      : count < 3
        ? ["Click the next corner", "Walls click straight and to 45°. Hold Shift for any other angle, or type a length and press Enter."]
        : ["Keep going, then click the first corner", "That finishes the outline. Press Enter to finish it from here."]
    : checked?.problem
      ? ["That shape needs a change", checked.problem]
      : ["Now choose your rooms", "Drag a corner or a wall to change the shape. Drag the dot on a wall to bend it."];

  const box = outline ? boxOf(outline) : null;
  const wall = picked !== null && drawing.closed ? { a: drawing.points[picked], b: drawing.points[(picked + 1) % count] } : null;

  return (
    <div className="draw-page" data-testid="draw-page">
      <section className="draw-stage" aria-label="Your house's outline">
        <DrawStage
          drawing={drawing}
          onChange={change}
          onUndo={undo}
          picked={picked}
          onPick={setPicked}
          problem={!!checked?.problem}
          level={levels[onFloor] ?? null}
          plan={plan?.plan ?? null}
          faded={working}
          garden={garden}
        />
        <header className="draw-says">
          <h1 data-testid="draw-says">{title}</h1>
          <p role="status">{hint}</p>
        </header>
        <Link href="/" className="new-close draw-close" aria-label="Close and go back home">
          <CloseIcon width={20} height={20} />
        </Link>
        <div className="draw-tools" role="toolbar" aria-label="Drawing">
          <button type="button" className="btn btn-secondary btn-md" onClick={undo} disabled={!undoable} data-testid="draw-undo">
            <UndoIcon width={16} height={16} /> Undo
          </button>
          <button type="button" className="btn btn-secondary btn-md" onClick={() => change(EMPTY)} disabled={!count} data-testid="draw-clear">
            <TrashIcon width={16} height={16} /> Start again
          </button>
          {levels.length > 1 && (
            <SegmentedControl label="Floor" size="md" value={String(onFloor)} options={levels.map((l, i) => ({ value: String(i), label: l.name }))} onChange={(v) => setFloor(Number(v))} testIdPrefix="draw-floor" />
          )}
        </div>
      </section>

      <aside className="draw-panel" aria-label="Your house">
        <div className="draw-panel-scroll">
          {!drawing.closed ? (
            <>
              <h2>Or start from a shape</h2>
              <p className="draw-note">Pick one, then pull it about until it&rsquo;s yours.</p>
              <div className="draw-shapes">
                {STARTING_SHAPES.map((s) => (
                  <button key={s.id} type="button" className="shape-option" onClick={() => change({ points: s.outline, closed: true })} data-testid={`draw-shape-${s.id}`}>
                    <Shape outline={s.outline} />
                    <span>{s.label}</span>
                  </button>
                ))}
              </div>
              <p className="draw-note">Once the outline is finished, say how many of each room you want and we&rsquo;ll lay them out inside it.</p>
            </>
          ) : (
            <>
              <h2>Your rooms</h2>
              <p className="draw-note" data-testid="draw-size">
                {areaText(area * storeys)} {storeys === 2 ? "over two storeys" : "on one storey"}. {ownPicks ? `${pickedBedrooms(picks)} bedrooms and ${pickedBathrooms(picks)} bathrooms.` : "We picked rooms to suit that; change any of them."}
              </p>
              <div className="draw-row">
                <span id="draw-storeys">Storeys</span>
                <SegmentedControl
                  labelledBy="draw-storeys"
                  value={String(storeys)}
                  options={[
                    { value: "1", label: "One" },
                    { value: "2", label: "Two" },
                  ]}
                  onChange={(v) => setStoreys(v === "2" ? 2 : 1)}
                  testIdPrefix="draw-storeys"
                />
              </div>
              <Rooms picks={picks} onChange={setOwnPicks} />
              <details className="rooms-more" open={picked !== null || undefined}>
                <summary data-testid="draw-exact">Exact sizes and the garden side</summary>
                <div className="draw-exact">
                  {box && (
                    <div className="dims-grid">
                      <NumberField label="Width over all" value={box.maxX - box.minX} decimals={2} testId="draw-width" onCommit={(width) => (width >= 2 && width <= 120 ? (change({ points: resized(drawing.points, { width }), closed: true }), true) : "Between 2 and 120 m")} />
                      <NumberField label="Depth over all" value={box.maxY - box.minY} decimals={2} testId="draw-depth" onCommit={(depth) => (depth >= 2 && depth <= 120 ? (change({ points: resized(drawing.points, { depth }), closed: true }), true) : "Between 2 and 120 m")} />
                    </div>
                  )}
                  {wall ? (
                    <NumberField
                      label="The wall you picked"
                      value={Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y)}
                      decimals={2}
                      testId="draw-wall-length"
                      onCommit={(length) => (length >= 0.5 && length <= 120 ? (change({ points: withLength(drawing.points, picked!, length), closed: true }), true) : "Between 0.5 and 120 m")}
                    />
                  ) : (
                    <p className="field-hint">Click a wall on the drawing to type its length.</p>
                  )}
                  <div className="draw-row">
                    <span id="draw-garden">Garden side</span>
                    <SegmentedControl labelledBy="draw-garden" value={garden} options={GARDENS} onChange={setGarden} testIdPrefix="draw-garden" />
                  </div>
                </div>
              </details>
            </>
          )}
        </div>
        {drawing.closed && (
          <footer className="draw-footer">
            {plan && !working && <Notes notes={plan.notes} />}
            {answer && !answer.ok && !working && (
              <p className="field-error" role="alert" data-testid="draw-problem">
                {onPage(answer.message)}
              </p>
            )}
            {error && (
              <p className="field-error" role="alert">
                {onPage(error)}
              </p>
            )}
            <button type="button" className="btn btn-primary btn-lg btn-block" disabled={!house || busy || (!!answer && !answer.ok && !working)} aria-busy={busy} onClick={() => void build()} data-testid="draw-build">
              {busy ? "Laying out your rooms…" : "Build my house"}
              {!busy && <ArrowRightIcon width={18} height={18} />}
            </button>
            <p className="draw-note">{wall ? `The wall you picked is ${lengthText(Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y))}.` : "You get a few layouts to choose from, and can change everything after."}</p>
          </footer>
        )}
      </aside>
    </div>
  );
}

/** What the planner did that wasn't asked for, or couldn't do. */
function Notes({ notes }: { notes: readonly string[] }) {
  const said = notes.filter((n) => /outline|space|small|added/i.test(n)).slice(0, 2);
  if (!said.length) return null;
  return (
    <ul className="draw-notes" data-testid="draw-notes">
      {said.map((n) => (
        <li key={n}>{n}</li>
      ))}
    </ul>
  );
}

function Rooms({ picks, onChange }: { picks: RoomPicks; onChange: (picks: RoomPicks) => void }) {
  const [beds, baths] = [pickedBedrooms(picks), pickedBathrooms(picks)];
  const row = (id: RoomPick) => {
    const spec = ROOM_PICK_SPECS[id];
    const n = picks[id] ?? 0;
    const why =
      id === "ensuite" && !picks.master_bedroom ? "it needs a master bedroom first"
      : spec.group === "bedrooms" && beds >= BRIEF_LIMITS.maxBedrooms ? `${BRIEF_LIMITS.maxBedrooms} bedrooms is the most`
      : spec.group === "bathrooms" && baths >= BRIEF_LIMITS.maxBathrooms ? `${BRIEF_LIMITS.maxBathrooms} bathrooms is the most`
      : undefined;
    return (
      <li key={id} className={`pick-card draw-pick${n ? " is-on" : ""}`} data-testid={`draw-pick-${id}`}>
        <RoomTile type={PICK_ROOM_TYPE[id]} size={36} className="pick-tile" />
        <span className="pick-text">
          <strong>{spec.label}</strong>
        </span>
        <CountStepper noun={spec.label.toLowerCase()} value={n} max={spec.max} disabledReason={why} onChange={(v) => onChange(cleanPicks({ ...picks, [id]: v }))} testIdPrefix={`draw-${id}`} />
      </li>
    );
  };
  return (
    <div className="draw-rooms">
      {ROOM_PICK_GROUPS.map(({ group, picks: ids }) => (
        <section key={group} className="pick-group">
          <h3>{ROOM_PICK_GROUP_LABEL[group]}</h3>
          <ul>{ids.map(row)}</ul>
        </section>
      ))}
    </div>
  );
}

function Shape({ outline }: { outline: ReadonlyArray<{ x: number; y: number }> }) {
  const b = boxOf(outline);
  const span = Math.max(b.maxX - b.minX, b.maxY - b.minY) * 1.12;
  const [cx, cy] = [(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2];
  return (
    <svg width={40} height={40} viewBox={`${cx - span / 2} ${-cy - span / 2} ${span} ${span}`} aria-hidden>
      <polygon points={outline.map((p) => `${p.x},${-p.y}`).join(" ")} fill="currentColor" fillOpacity={0.16} stroke="currentColor" strokeWidth={span * 0.045} strokeLinejoin="round" />
    </svg>
  );
}

