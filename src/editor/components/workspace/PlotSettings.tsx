"use client";

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { NumberField, SegmentedControl } from "@/components/ui/controls";
import { RedoIcon, UndoIcon, WarningIcon } from "@/components/ui/icons";
import { lengthText } from "@/components/units";
import { groundRect, groundsOf, leastGaps, plotRound } from "@/domain/exterior/grounds";
import { compassSide, rearSideOf, streetSide, type StreetSide } from "@/domain/exterior/facing";
import { gapsOf, houseSideFacing, moveEdge, moveGarden, moveStreet, plotEdge, slideHouse, toPlot, turnHouse, type PlotLay } from "@/domain/exterior/plotLay";
import { analyzeEnvelope } from "@/domain/geometry/envelope";
import { SIDE_NORMAL } from "@/domain/geometry/outline";
import { rectToPolygon } from "@/domain/geometry/polygons";
import { dot } from "@/domain/geometry/vector";
import type { Level, Point2 } from "@/domain/plan/types";
import { PLOT_SIDES, type PlotSide, type Site } from "@/domain/project/site";
import { showPlot3d, spin3d } from "../../rendering/three/registry";
import { editor, editorStores, useDocumentState, useProjectState } from "../../state/editor";

/**
 * The house on its plot: turn it, slide it, and say where the street, the
 * garden and the boundaries are. The little map has the street along its foot,
 * and everything on it can be dragged; the controls under it do the same.
 */

const STEP = 5;
/** How long after the last touch of the slider the house is turned in 3D, ms. */
const REST = 220;

const HOUSE_SIDES: ReadonlyArray<{ value: StreetSide; label: string }> = [
  { value: "front", label: "Front" },
  { value: "left", label: "Left" },
  { value: "right", label: "Right" },
  { value: "back", label: "Back" },
];

const EDGE_LABEL: Record<PlotSide, string> = { front: "To the street", rear: "Behind", left: "Left", right: "Right" };

/** Keeps a change, as one step to undo; a turned house is seen to turn. */
function keep(site: Site) {
  const turn = () => editorStores.project.getState().site?.place?.turn ?? 0;
  const was = turn();
  editor.setPlace(site);
  return turn() - was;
}

export function PlotSettings() {
  const level = useDocumentState((s) => s.history.present.levels[0]);
  const saved = useProjectState((s) => s.site);
  /** The change being made, before it's let go. */
  const [draft, setDraft] = useState<{ site: Site } | null>(null);
  const site = draft ? draft.site : saved;
  const round = plotRound(level, site);

  // The whole plot in view with the street nearest, like the little map, after every change.
  useEffect(() => showPlot3d(), [saved]);

  const settle = useCallback((next: Site) => {
    setDraft(null);
    const turned = keep(next);
    if (turned) spin3d(turned);
  }, []);

  // The slider turns the little map at once, and the house when it rests.
  const resting = useRef<{ timer: ReturnType<typeof setTimeout>; site: Site } | null>(null);
  const flush = useCallback(() => {
    const waiting = resting.current;
    if (!waiting) return;
    clearTimeout(waiting.timer);
    resting.current = null;
    settle(waiting.site);
  }, [settle]);
  useEffect(() => flush, [flush]);

  if (!round) return <p className="field-hint">The house needs a closed outline first.</p>;
  const { lay } = round;
  const rear = rearSideOf(level);
  const gaps = gapsOf(lay);
  const turn = Math.round(lay.turn);
  const slideTo = (to: number) => {
    if (resting.current) clearTimeout(resting.current.timer);
    const next = turnHouse(saved, level, to);
    setDraft({ site: next });
    resting.current = { site: next, timer: setTimeout(flush, REST) };
  };
  const quarter = (way: 1 | -1) => {
    flush();
    const now = editorStores.project.getState().site;
    settle(turnHouse(now, level, (now?.place?.turn ?? 0) + way * 90));
  };
  const streetAt = streetSide(houseSideFacing(lay, "front"), rear);
  const gardenAt = streetSide(houseSideFacing(lay, lay.garden), rear);
  const over = PLOT_SIDES.filter((s) => gaps[s] < 0);
  return (
    <section className="panel-section plot-settings" data-testid="plot-settings">
      <div>
        <h2 className="panel-title">Plot</h2>
        <p className="field-hint">Drag the house, its round handle or an edge of the plot. Nothing on the house changes.</p>
      </div>
      <PlotMap level={level} site={site} lay={lay} onDraft={(s) => setDraft(s && { site: s })} onDone={settle} />
      {over.length > 0 && (
        <p className="plot-problem" role="status" data-testid="plot-problem">
          <WarningIcon width={16} height={16} /> The house reaches past the edge of the plot. Make the plot bigger, or turn the house.
        </p>
      )}
      <div className="field">
        <span className="field-label">Street is at the house&apos;s</span>
        <SegmentedControl label="Street side" value={streetAt} options={HOUSE_SIDES} onChange={(s) => editor.setPlace(moveStreet(saved, lay, compassSide(s, rear)))} testIdPrefix="plot-street" />
      </div>
      <div className="field">
        <span className="field-label">Garden is at the house&apos;s</span>
        <SegmentedControl
          label="Garden side"
          value={gardenAt}
          options={HOUSE_SIDES}
          onChange={(s) => {
            const side = PLOT_SIDES.find((p) => houseSideFacing(lay, p) === compassSide(s, rear))!;
            editor.setPlace(moveGarden(saved, side));
          }}
          testIdPrefix="plot-garden"
        />
      </div>
      <div className="field">
        <label htmlFor="plot-turn" className="field-label">
          Turn the house <output data-testid="plot-turn-value">{turn}°</output>
        </label>
        <div className="plot-turn">
          <button type="button" className="icon-btn" aria-label="A quarter turn left" data-tooltip="A quarter turn left" onClick={() => quarter(-1)} data-testid="plot-turn-left">
            <UndoIcon width={18} height={18} />
          </button>
          <input id="plot-turn" type="range" min={0} max={360 - STEP} step={STEP} value={turn} aria-valuetext={`${turn} degrees`} onChange={(e) => slideTo(Number(e.target.value))} data-testid="plot-turn" />
          <button type="button" className="icon-btn" aria-label="A quarter turn right" data-tooltip="A quarter turn right" data-tooltip-side="left" onClick={() => quarter(1)} data-testid="plot-turn-right">
            <RedoIcon width={18} height={18} />
          </button>
        </div>
      </div>
      <div className="field">
        <span className="field-label">From the house to each boundary</span>
        <div className="plot-gaps">
          {(["front", "rear", "left", "right"] as const).map((side) => (
            <NumberField
              key={side}
              label={EDGE_LABEL[side]}
              value={gaps[side]}
              decimals={1}
              onCommit={(v) => {
                const least = leastGaps(level, lay)[side];
                if (v < least - 0.05) return `At least ${lengthText(least, 1)}`;
                settle(moveEdge(saved, lay, side, v, leastGaps(level, lay)));
                return true;
              }}
              testId={`plot-gap-${side}`}
            />
          ))}
        </div>
        <p className="field-hint">Left and right are as you see them from the street.</p>
      </div>
    </section>
  );
}

type Grab = { kind: "turn" } | { kind: "slide" } | { kind: "edge"; side: PlotSide };

interface MapDrag {
  grab: Grab;
  id: number;
  /** The pointer where it began, in the map's metres. */
  from: Point2;
  /** The site and how it lay then. */
  site: Site | undefined;
  lay: PlotLay;
  latest: Site | null;
}

/** The map's size, px. */
const W = 280;
const H = 236;
/** Room past the plot for the street and its name, and round it, m. */
const STREET = 4.5;
const ROUND = 1.5;

/** From above with the street along the foot, whichever way the plan is up. */
function mapOf(lay: PlotLay) {
  const right = SIDE_NORMAL[plotEdge("right", lay.rear)];
  const down = SIDE_NORMAL[plotEdge("front", lay.rear)];
  const at = (p: Point2): Point2 => {
    const d = { x: p.x - lay.about.x, y: p.y - lay.about.y };
    return { x: dot(d, right), y: dot(d, down) };
  };
  const corners = [at({ x: lay.plot.minX, y: lay.plot.minY }), at({ x: lay.plot.maxX, y: lay.plot.maxY })];
  const plot = { x0: Math.min(corners[0].x, corners[1].x), x1: Math.max(corners[0].x, corners[1].x), y0: Math.min(corners[0].y, corners[1].y), y1: Math.max(corners[0].y, corners[1].y) };
  return { at, plot };
}

type Frame = { x: number; y: number; scale: number };

const framed = ({ x0, x1, y0, y1 }: ReturnType<typeof mapOf>["plot"]): Frame => {
  const scale = Math.min(W / (x1 - x0 + 2 * ROUND), H / (y1 - y0 + ROUND + STREET));
  return { scale, x: (x0 + x1) / 2 - W / scale / 2, y: (y0 - ROUND + y1 + STREET) / 2 - H / scale / 2 };
};

function PlotMap({ level, site, lay, onDraft, onDone }: { level: Level; site: Site | undefined; lay: PlotLay; onDraft: (site: Site | null) => void; onDone: (site: Site) => void }) {
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<MapDrag | null>(null);
  /** The map holds still while something on it is dragged. */
  const [held, setHeld] = useState<{ frame: Frame; sliding: PlotLay | null } | null>(null);
  const { at, plot } = mapOf(lay);
  const frame = held?.frame ?? framed(plot);
  const px = (v: number) => v / frame.scale;
  const env = analyzeEnvelope(level);
  if (!env.ok) return null;
  const path = (ring: readonly Point2[]) => `M${ring.map((p) => at(toPlot(lay, p))).map((p) => `${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join("L")}Z`;
  const frontNormal = SIDE_NORMAL[compassSide("front", lay.rear)];
  const { outsideRect: r } = env.info;
  const deep = Math.abs(frontNormal.x) * (r.maxX - r.minX) + Math.abs(frontNormal.y) * (r.maxY - r.minY);
  const turned = (lay.turn * Math.PI) / 180;
  /** The way the front of the house looks, on the map. */
  const ahead = { x: -Math.sin(turned), y: Math.cos(turned) };
  const handle = { x: ahead.x * (deep / 2 + px(22)), y: ahead.y * (deep / 2 + px(22)) };
  /** Where "Front" stands in from the wall: its word is wider than it's tall. */
  const inset = px(12 + 10 * Math.abs(ahead.x));
  const nose = { x: ahead.x * (deep / 2), y: ahead.y * (deep / 2) };
  const gaps = gapsOf(lay);

  const point = (e: { clientX: number; clientY: number }): Point2 => {
    const box = svg.current!.getBoundingClientRect();
    return { x: frame.x + ((e.clientX - box.left) / box.width) * px(W), y: frame.y + ((e.clientY - box.top) / box.height) * px(H) };
  };
  const start = (e: ReactPointerEvent<SVGElement>, grab: Grab) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    drag.current = { grab, id: e.pointerId, from: point(e), site, lay, latest: null };
    setHeld({ frame, sliding: grab.kind === "slide" ? lay : null });
    svg.current!.setPointerCapture(e.pointerId);
  };
  const move = (e: ReactPointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const p = point(e);
    const by = { x: p.x - d.from.x, y: p.y - d.from.y };
    if (!d.latest && Math.hypot(by.x, by.y) < px(3)) return;
    if (d.grab.kind === "turn") d.latest = turnHouse(d.site, level, Math.round((Math.atan2(-p.x, p.y) * 180) / Math.PI / STEP) * STEP);
    else if (d.grab.kind === "slide") d.latest = slideHouse(d.site, d.lay, { right: half(by.x), back: half(-by.y) });
    else {
      const { side } = d.grab;
      const out = side === "left" ? -by.x : side === "right" ? by.x : side === "rear" ? -by.y : by.y;
      d.latest = moveEdge(d.site, d.lay, side, half(gapsOf(d.lay)[side] + out), leastGaps(level, d.lay));
    }
    onDraft(d.latest);
  };
  const end = (e: ReactPointerEvent<SVGSVGElement>, done: boolean) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    setHeld(null);
    if (done && d.latest) onDone(d.latest);
    else onDraft(null);
  };

  // While it slides, the house moves and the plot holds still; the lay has the house in the middle of things, so the picture is shifted.
  const slid = held?.sliding ? shiftOf(held.sliding, lay) : { x: 0, y: 0 };
  const edges: Array<{ side: PlotSide; x1: number; y1: number; x2: number; y2: number; label: Point2 }> = [
    { side: "rear", x1: plot.x0, y1: plot.y0, x2: plot.x1, y2: plot.y0, label: { x: 0, y: (plot.y0 + houseEdge(lay, "rear")) / 2 } },
    { side: "front", x1: plot.x0, y1: plot.y1, x2: plot.x1, y2: plot.y1, label: { x: 0, y: (plot.y1 + houseEdge(lay, "front")) / 2 } },
    { side: "left", x1: plot.x0, y1: plot.y0, x2: plot.x0, y2: plot.y1, label: { x: (plot.x0 + houseEdge(lay, "left")) / 2, y: 0 } },
    { side: "right", x1: plot.x1, y1: plot.y0, x2: plot.x1, y2: plot.y1, label: { x: (plot.x1 + houseEdge(lay, "right")) / 2, y: 0 } },
  ];
  // A size stands clear of the handle that turns the house.
  for (const { side, label } of edges) {
    if (Math.abs(label.x - handle.x) > px(30) || Math.abs(label.y - handle.y) > px(18)) continue;
    if (side === "left" || side === "right") label.y = handle.y + px(24);
    else label.x = handle.x + px(34);
  }
  const far = px(Math.max(W, H)) * 2;
  return (
    <svg
      ref={svg}
      className="plot-map"
      viewBox={`${frame.x} ${frame.y} ${px(W)} ${px(H)}`}
      width={W}
      height={H}
      role="img"
      aria-label="The house on its plot from above, with the street at the bottom"
      onPointerMove={move}
      onPointerUp={(e) => end(e, true)}
      onPointerCancel={(e) => end(e, false)}
      data-testid="plot-map"
    >
      <g transform={`translate(${slid.x} ${slid.y})`}>
        <rect x={-far} y={plot.y1 + 0.6} width={far * 2} height={far} className="plot-street" />
        <text x={(plot.x0 + plot.x1) / 2} y={plot.y1 + 0.6 + px(20)} fontSize={px(12)} className="plot-street-name">
          Street
        </text>
        <rect x={plot.x0} y={plot.y0} width={plot.x1 - plot.x0} height={plot.y1 - plot.y0} className="plot-ground" />
        <GardenName lay={lay} plot={plot} size={px(12)} />
        {groundsOf(level).map((g) => (
          <path key={g.id} d={path(rectToPolygon(groundRect(g)).outer)} className={`plot-thing${g.kind === "driveway" ? " is-paving" : ""}`} />
        ))}
        <path d={path(env.info.outsideRing)} className="plot-house" strokeWidth={px(2)} onPointerDown={(e) => start(e, { kind: "slide" })} data-testid="plot-house" />
        {edges.map(({ side, label, ...line }) => (
          <g key={side} className={`plot-edge is-${side === "left" || side === "right" ? "upright" : "level"}`} onPointerDown={(e) => start(e, { kind: "edge", side })}>
            <line {...line} strokeWidth={px(2)} className="plot-line" />
            <line {...line} strokeWidth={px(18)} className="plot-grab" />
            <circle cx={(line.x1 + line.x2) / 2} cy={(line.y1 + line.y2) / 2} r={px(5)} strokeWidth={px(2)} className="plot-knob" data-testid={`plot-edge-${side}`} />
            {gaps[side] * frame.scale > 26 && (
              <text x={label.x} y={label.y + px(4)} fontSize={px(11)} className="plot-size">
                {lengthText(gaps[side], 1)}
              </text>
            )}
          </g>
        ))}
        <text x={ahead.x * (deep / 2 - inset)} y={ahead.y * (deep / 2 - inset) + px(4)} fontSize={px(11)} className="plot-front">
          Front
        </text>
        <line x1={nose.x} y1={nose.y} x2={handle.x} y2={handle.y} strokeWidth={px(2)} className="plot-arm" />
        <circle cx={handle.x} cy={handle.y} r={px(16)} className="plot-grab" onPointerDown={(e) => start(e, { kind: "turn" })} data-testid="plot-turn-handle" />
        <circle cx={handle.x} cy={handle.y} r={px(8)} strokeWidth={px(2)} className="plot-turner" />
      </g>
    </svg>
  );
}

const half = (v: number) => Math.round(v * 2) / 2;

/** Where a side of the house is on the map, across or down. */
function houseEdge(lay: PlotLay, side: PlotSide): number {
  const { plot } = mapOf({ ...lay, plot: lay.house });
  return { left: plot.x0, right: plot.x1, rear: plot.y0, front: plot.y1 }[side];
}

/** How far the house has been slid since, on the map: right and down. */
function shiftOf(was: PlotLay, now: PlotLay): Point2 {
  const [a, b] = [gapsOf(was), gapsOf(now)];
  return { x: b.left - a.left, y: a.front - b.front };
}

/** "Garden", in the widest stretch of the side it's on. */
function GardenName({ lay, plot, size }: { lay: PlotLay; plot: ReturnType<typeof mapOf>["plot"]; size: number }) {
  if (gapsOf(lay)[lay.garden] < size * 3) return null;
  const upright = lay.garden === "left" || lay.garden === "right";
  const x = lay.garden === "left" ? plot.x0 + size * 1.4 : lay.garden === "right" ? plot.x1 - size * 1.4 : 0;
  const y = lay.garden === "rear" ? plot.y0 + size * 1.8 : lay.garden === "front" ? plot.y1 - size * 1.2 : 0;
  return (
    <text x={x} y={y} fontSize={size} className="plot-garden-name" transform={upright ? `rotate(-90 ${x} ${y})` : undefined}>
      Garden
    </text>
  );
}
