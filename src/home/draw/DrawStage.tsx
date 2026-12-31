"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { FitIcon, MinusIcon, PlusIcon } from "@/components/ui/icons";
import { useLengthText } from "@/components/units";
import type { EnvelopeSide } from "@/domain/geometry/envelope";
import { edgeNormal, OPPOSITE_SIDE, SIDE_NORMAL } from "@/domain/geometry/outline";
import { ringSignedArea } from "@/domain/geometry/polygons";
import type { Level, PlanDocument, Point2 } from "@/domain/plan/types";
import { PlanDrawing, stairsOn } from "@/editor/components/designer/PlanThumbnail";
import { buildPlanScene } from "@/editor/rendering/scene/planScene";
import { boxOf, finished, movedCorner, nextCorner, withCorner, type Snapped } from "@/domain/geometry/outlineDrawing";

export interface Drawing {
  points: Point2[];
  /** The outline is finished: its last wall runs back to the first corner. */
  closed: boolean;
}

interface View {
  /** Plan point in the middle of the stage. */
  x: number;
  y: number;
  /** Pixels per metre. */
  k: number;
}

/** What's being dragged, and the outline as it was. */
type Drag =
  | { kind: "pan"; from: Point2; view: View; moved: boolean }
  | { kind: "corner"; index: number; ring: Point2[]; moved: boolean; from: Point2 }
  | { kind: "wall"; index: number; ring: Point2[]; moved: boolean; from: Point2 };

const START: View = { x: 9, y: 6, k: 34 };
/** A pointer that moves less than this many pixels has clicked, not dragged. */
const CLICK = 4;
const REACH = 11;

/**
 * The page a house is drawn on. Until the outline is finished a click puts a
 * corner down; after, corners and walls drag. Dragging the page moves it, and
 * the wheel zooms on the pointer.
 */
export function DrawStage({
  drawing,
  onChange,
  onUndo,
  picked,
  onPick,
  problem,
  level,
  plan,
  faded,
  garden,
}: {
  drawing: Drawing;
  onChange: (next: Drawing) => void;
  onUndo: () => void;
  picked: number | null;
  onPick: (wall: number | null) => void;
  problem: boolean;
  /** The floor to show inside the outline. */
  level: Level | null;
  plan: PlanDocument | null;
  /** The rooms shown are for picks since changed. */
  faded: boolean;
  garden: EnvelopeSide;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 1000, height: 800 });
  const [view, setView] = useState<View>(START);
  const [pointer, setPointer] = useState<Point2 | null>(null);
  const [free, setFree] = useState(false);
  const [typed, setTyped] = useState("");
  const [drag, setDrag] = useState<Drag | null>(null);
  const [moving, setMoving] = useState<{ points: Point2[]; guides: Point2[] } | null>(null);
  const lengthText = useLengthText();

  const { closed } = drawing;
  const points = moving?.points ?? drawing.points;
  const toScreen = (p: Point2): Point2 => ({ x: size.width / 2 + (p.x - view.x) * view.k, y: size.height / 2 - (p.y - view.y) * view.k });
  const toPlan = (p: Point2): Point2 => ({ x: view.x + (p.x - size.width / 2) / view.k, y: view.y - (p.y - size.height / 2) / view.k });
  const reach = REACH / view.k;

  const fit = useCallback((ring: readonly Point2[], box: { width: number; height: number }) => {
    if (ring.length < 2 || !box.width) return setView(START);
    const b = boxOf(ring);
    // Room round it for the lengths, the words at the top and the buttons below.
    const k = Math.min(90, Math.max(3, Math.min((box.width - 190) / Math.max(1, b.maxX - b.minX), (box.height - 270) / Math.max(1, b.maxY - b.minY))));
    setView({ x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 + 20 / k, k });
  }, []);

  useLayoutEffect(() => {
    const el = host.current!;
    const measure = () => setSize({ width: el.clientWidth, height: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // A shape picked, or an outline just finished, is brought into view; changing it by hand leaves the view alone.
  const latest = useRef(drawing);
  useLayoutEffect(() => {
    latest.current = drawing;
  });
  useEffect(() => {
    const el = host.current!;
    if (closed) fit(latest.current.points, { width: el.clientWidth, height: el.clientHeight });
  }, [closed, fit]);

  const typedLength = Number(typed.replace(",", "."));
  const next: Snapped | null = !closed && pointer && !drag ? nextCorner(points, pointer, reach, { free, length: typedLength || null }) : null;

  const finish = useCallback(() => {
    if (closed || drawing.points.length < 3) return;
    const ring = finished(drawing.points);
    if (ring.length >= 3) onChange({ points: ring, closed: true });
    setTyped("");
  }, [closed, drawing.points, onChange]);
  const place = (at: Snapped) => {
    if (at.closes) return finish();
    const last = drawing.points[drawing.points.length - 1];
    if (last && Math.hypot(last.x - at.point.x, last.y - at.point.y) < 0.1) return;
    onChange({ points: [...drawing.points, at.point], closed: false });
    setTyped("");
  };

  // Keys work wherever the pointer is, except while typing in a field.
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  useLayoutEffect(() => {
    keys.current = (e) => {
      setFree(e.shiftKey);
      if (e.type === "keyup") return;
      const el = e.target as HTMLElement | null;
      if (el?.closest("input, textarea, select")) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !e.shiftKey) {
        e.preventDefault();
        onUndo();
      } else if (closed) {
        if (e.key === "Escape") onPick(null);
      } else if (/^[0-9.,]$/.test(e.key) && drawing.points.length && !e.ctrlKey && !e.metaKey) setTyped((t) => (t + e.key).slice(0, 6));
      else if (e.key === "Backspace") {
        e.preventDefault();
        if (typed) setTyped(typed.slice(0, -1));
        else onUndo();
      } else if (e.key === "Escape") setTyped("");
      else if (e.key === "Enter" && !el?.closest("button, a, summary")) {
        if (typedLength && next) place(next);
        else finish();
      }
    };
  });
  useEffect(() => {
    const handle = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", handle);
    window.addEventListener("keyup", handle);
    return () => {
      window.removeEventListener("keydown", handle);
      window.removeEventListener("keyup", handle);
    };
  }, []);

  const zoomBy = (by: number, about: Point2 = { x: size.width / 2, y: size.height / 2 }) =>
    setView((v) => {
      const k = Math.min(160, Math.max(3, v.k * by));
      const at = { x: v.x + (about.x - size.width / 2) / v.k, y: v.y - (about.y - size.height / 2) / v.k };
      return { x: at.x - (about.x - size.width / 2) / k, y: at.y + (about.y - size.height / 2) / k, k };
    });
  // Wheel listeners from React can't stop the page scrolling.
  const wheel = useRef(zoomBy);
  useLayoutEffect(() => {
    wheel.current = zoomBy;
  });
  useEffect(() => {
    const el = host.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey || !e.shiftKey) wheel.current(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), { x: e.clientX - r.left, y: e.clientY - r.top });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const where = (e: ReactPointerEvent): Point2 => {
    const r = host.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const grab = (e: ReactPointerEvent, make: (from: Point2) => Drag) => {
    if (e.button > 1) return;
    e.stopPropagation();
    host.current!.setPointerCapture(e.pointerId);
    setDrag(make(where(e)));
  };
  const onMove = (e: ReactPointerEvent) => {
    const s = where(e);
    setPointer(toPlan(s));
    setFree(e.shiftKey);
    if (!drag) return;
    const moved = drag.moved || Math.hypot(s.x - drag.from.x, s.y - drag.from.y) > CLICK;
    if (!moved) return;
    if (!drag.moved) setDrag({ ...drag, moved });
    if (drag.kind === "pan") return setView({ ...drag.view, x: drag.view.x - (s.x - drag.from.x) / drag.view.k, y: drag.view.y + (s.y - drag.from.y) / drag.view.k });
    const at = toPlan(s);
    if (drag.kind === "corner") {
      const to = movedCorner(drag.ring, drag.index, at, reach, e.shiftKey);
      return setMoving({ points: withCorner(drag.ring, drag.index, to.point), guides: to.guides });
    }
    // A wall slides square to itself, in steps of a tenth of a metre.
    const n = drag.ring.length;
    const [a, b] = [drag.ring[drag.index], drag.ring[(drag.index + 1) % n]];
    const out = edgeNormal({ start: a, end: b });
    const from = toPlan(drag.from);
    const by = Math.round(((at.x - from.x) * out.x + (at.y - from.y) * out.y) * (e.shiftKey ? 100 : 10)) / (e.shiftKey ? 100 : 10);
    const shift = (p: Point2) => ({ x: Math.round((p.x + out.x * by) * 1000) / 1000, y: Math.round((p.y + out.y * by) * 1000) / 1000 });
    setMoving({ points: withCorner(withCorner(drag.ring, drag.index, shift(a)), (drag.index + 1) % n, shift(b)), guides: [] });
  };
  const onUp = (e: ReactPointerEvent) => {
    if (!drag) return;
    setDrag(null);
    if (drag.moved) {
      if (moving) {
        const ring = finished(moving.points);
        onChange({ points: ringSignedArea(moving.points) > 0 && ring.length >= 3 ? ring : moving.points, closed: true });
      }
      setMoving(null);
      return;
    }
    if (e.type === "pointercancel") return;
    if (drag.kind === "wall") onPick(drag.index);
    else if (drag.kind === "pan") {
      if (closed) onPick(null);
      else if (e.button === 0) place(nextCorner(drawing.points, toPlan(where(e)), reach, { free: e.shiftKey, length: typedLength || null }));
    }
  };

  /** Moves a corner with the arrow keys, or takes it out. */
  const nudge = (index: number, e: React.KeyboardEvent) => {
    const by = e.shiftKey ? 1 : 0.1;
    const to = { ArrowLeft: [-by, 0], ArrowRight: [by, 0], ArrowUp: [0, by], ArrowDown: [0, -by] }[e.key];
    if (to) {
      e.preventDefault();
      const p = drawing.points[index];
      onChange({ points: withCorner(drawing.points, index, { x: Math.round((p.x + to[0]) * 1000) / 1000, y: Math.round((p.y + to[1]) * 1000) / 1000 }), closed: true });
    } else if ((e.key === "Delete" || e.key === "Backspace") && drawing.points.length > 3) {
      e.preventDefault();
      onChange({ points: drawing.points.filter((_, i) => i !== index), closed: true });
    }
  };

  const path = (ring: readonly Point2[]) => ring.map((p) => toScreen(p)).map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const origin = toScreen({ x: 0, y: 0 });
  // Grid lines a metre apart, or five where a metre is too fine to see.
  const grid = view.k * (view.k < 14 ? 5 : 1);
  const walls = points.map((a, i) => ({ a, b: points[(i + 1) % points.length], i })).slice(0, closed ? points.length : -1);
  const ccw = points.length < 3 || ringSignedArea(points) > 0;
  const last = points[points.length - 1];
  const scene = closed && !moving && level ? buildPlanScene(level) : null;
  const box = points.length ? boxOf(points) : null;

  /** A wall's length, on a pill just outside it. */
  const pill = (a: Point2, b: Point2, key: string, options: { text?: string; live?: boolean } = {}) => {
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    if (l < 0.05) return null;
    const [p, q] = [toScreen(a), toScreen(b)];
    const words = options.text ?? lengthText(l);
    const width = words.length * 7 + 16;
    if (!options.live && Math.hypot(p.x - q.x, p.y - q.y) < width * 0.8) return null;
    const out = edgeNormal({ start: a, end: b });
    const side = ccw ? 1 : -1;
    const away = 16 + (Math.abs(out.x) * width) / 2;
    const at = { x: (p.x + q.x) / 2 + out.x * side * away, y: (p.y + q.y) / 2 - out.y * side * away };
    return (
      <g key={key} className={`draw-pill${options.live ? " is-live" : ""}`} transform={`translate(${at.x.toFixed(1)} ${at.y.toFixed(1)})`} pointerEvents="none">
        <rect x={-width / 2} y={-11} width={width} height={22} rx={11} />
        <text y={4}>{words}</text>
      </g>
    );
  };
  const sideWord = (side: EnvelopeSide, word: string) => {
    if (!box) return null;
    const n = SIDE_NORMAL[side];
    const at = toScreen({ x: (box.minX + box.maxX) / 2 + (n.x * (box.maxX - box.minX)) / 2, y: (box.minY + box.maxY) / 2 + (n.y * (box.maxY - box.minY)) / 2 });
    return (
      <text className="draw-side" x={at.x + n.x * 96} y={at.y - n.y * 48 + 4}>
        {word}
      </text>
    );
  };

  return (
    <div
      ref={host}
      className={`draw-canvas${closed ? " is-closed" : " is-drawing"}${drag?.kind === "pan" && drag.moved ? " is-panning" : ""}`}
      data-testid="draw-canvas"
      data-view={`${view.x},${view.y},${view.k}`}
      onPointerDown={(e) => grab(e, (from) => ({ kind: "pan", from, view, moved: false }))}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onPointerLeave={() => !drag && setPointer(null)}
      onDoubleClick={finish}
    >
      <svg width={size.width} height={size.height}>
        <defs>
          <pattern id="draw-grid" width={grid} height={grid} patternUnits="userSpaceOnUse" x={origin.x} y={origin.y}>
            <circle cx={0.5} cy={0.5} r={1.1} />
          </pattern>
        </defs>
        <rect className="draw-grid" width={size.width} height={size.height} fill="url(#draw-grid)" />

        {closed && <polygon className={`draw-house${problem ? " is-wrong" : ""}`} points={path(points)} />}
        {scene && plan && box && (
          <g opacity={faded ? 0.45 : 1} className="draw-plan" data-testid="draw-plan">
            {/* Plans start from their own corner; this one goes back where it was drawn. */}
            <g transform={`translate(${toScreen({ x: box.minX, y: box.minY }).x} ${toScreen({ x: box.minX, y: box.minY }).y}) scale(${view.k} ${-view.k})`}>
              <PlanDrawing scene={scene} detail stairs={stairsOn(plan, level ?? undefined)} />
            </g>
            {scene.rooms.map((room) => {
              const width = (room.bounds.maxX - room.bounds.minX) * view.k;
              const words = room.name.split(" ");
              const long = Math.max(...words.map((w) => w.length)) * 6.6;
              if (width < long + 6 || (room.bounds.maxY - room.bounds.minY) * view.k < 18) return null;
              const lines = width >= room.name.length * 6.6 + 6 ? [room.name] : words;
              const at = toScreen({ x: box.minX + room.label.x, y: box.minY + room.label.y });
              return (
                <text key={room.id} className="draw-room" x={at.x} y={at.y + 4 - (lines.length - 1) * 7}>
                  {lines.map((line, i) => (
                    <tspan key={i} x={at.x} dy={i ? 14 : 0}>
                      {line}
                    </tspan>
                  ))}
                </text>
              );
            })}
          </g>
        )}
        {closed && sideWord(garden, "GARDEN")}
        {closed && sideWord(OPPOSITE_SIDE[garden], "STREET")}

        {(moving?.guides ?? next?.guides ?? []).map((g, i) => {
          const to = moving && drag?.kind === "corner" ? moving.points[drag.index] : next?.point;
          if (!to) return null;
          const [p, q] = [toScreen(g), toScreen(to)];
          return <line key={i} className="draw-guide" x1={p.x} y1={p.y} x2={q.x} y2={q.y} />;
        })}

        {!closed && points.length > 1 && <polyline className="draw-line" points={path(points)} />}
        {!closed && last && next && !drag && <polyline className="draw-line is-next" points={path([last, next.point])} />}
        {closed && !scene && <polygon className={`draw-line${problem ? " is-wrong" : ""}`} points={path(points)} />}

        {closed &&
          walls.map(({ a, b, i }) => {
            const [p, q] = [toScreen(a), toScreen(b)];
            return (
              <line
                key={i}
                className={`draw-wall${picked === i ? " is-picked" : ""}`}
                x1={p.x}
                y1={p.y}
                x2={q.x}
                y2={q.y}
                data-testid={`draw-wall-${i}`}
                onPointerDown={(e) => grab(e, (from) => ({ kind: "wall", index: i, ring: drawing.points, from, moved: false }))}
              />
            );
          })}
        {walls.map(({ a, b, i }) => pill(a, b, `len-${i}`))}
        {!closed && last && next && pill(last, next.point, "next", { live: true, ...(typed ? { text: `${typed} m` } : {}) })}

        {closed &&
          !drag &&
          walls.map(({ a, b, i }) => {
            const [p, q] = [toScreen(a), toScreen(b)];
            if (Math.hypot(p.x - q.x, p.y - q.y) < 70) return null;
            const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
            return (
              <circle
                key={i}
                className="draw-bend"
                cx={(p.x + q.x) / 2}
                cy={(p.y + q.y) / 2}
                r={5}
                data-testid={`draw-bend-${i}`}
                onPointerDown={(e) =>
                  grab(e, (from) => ({ kind: "corner", index: i + 1, ring: [...drawing.points.slice(0, i + 1), mid, ...drawing.points.slice(i + 1)], from, moved: false }))
                }
              />
            );
          })}
        {points.map((p, i) => {
          const s = toScreen(p);
          return closed ? (
            <circle
              key={i}
              className="draw-corner"
              cx={s.x}
              cy={s.y}
              r={8}
              tabIndex={0}
              role="button"
              aria-label={`Corner ${i + 1}. Arrow keys move it, Delete takes it out.`}
              data-testid={`draw-corner-${i}`}
              onKeyDown={(e) => nudge(i, e)}
              onPointerDown={(e) => grab(e, (from) => ({ kind: "corner", index: i, ring: drawing.points, from, moved: false }))}
            />
          ) : (
            <circle key={i} className={`draw-corner${i === 0 && points.length > 2 ? " is-first" : ""}${i === 0 && next?.closes ? " is-target" : ""}`} cx={s.x} cy={s.y} r={i === 0 && points.length > 2 ? 9 : 5} pointerEvents="none" />
          );
        })}
        {!closed && next && !next.closes && !drag && <circle className="draw-cursor" cx={toScreen(next.point).x} cy={toScreen(next.point).y} r={5} pointerEvents="none" />}
      </svg>
      <div className="draw-zoom" role="group" aria-label="Zoom" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
        <button type="button" className="icon-btn" aria-label="Zoom in" onClick={() => zoomBy(1.25)}>
          <PlusIcon width={16} height={16} />
        </button>
        <button type="button" className="icon-btn" aria-label="Zoom out" onClick={() => zoomBy(0.8)}>
          <MinusIcon width={16} height={16} />
        </button>
        <button type="button" className="icon-btn" aria-label="Fit the house in view" onClick={() => fit(points, size)}>
          <FitIcon width={16} height={16} />
        </button>
      </div>
    </div>
  );
}
