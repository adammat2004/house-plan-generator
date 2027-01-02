"use client";

import { useEffect, useRef, useState } from "react";
import { assessHouse, houseArea } from "@/domain/design/analysis";
import { isBasement, levelOf, storeysWord } from "@/domain/plan/levels";
import { DEFAULT_APPEARANCE } from "@/domain/project/schema";
import { editor, editorStores, useDocumentState, useSessionState } from "../../state/editor";
import { usePhoneLayout } from "../../components/shell/phone";
import { committedOrStaged, insideOf } from "../../state/stores";
import { enterRoom, insideStore, pickInside, putDown, showPart } from "../../components/workspace/inside";
import { checkPart, commitPart, copyExtension, copyGround, pickElement, pickExtension, pickGround, pickOpening, pickWall, pickWing } from "../../components/workspace/outsideParts";
import { drawStore, setSketch } from "../../components/workspace/drawOnHouse";
import { placeAt, placeOver, placingStore } from "../../components/workspace/placing";
import type { Site } from "@/domain/project/site";
import { undergroundView } from "./buildingModel";
import { registerViewer } from "./registry";
import { HouseViewer, type ViewerState } from "./viewer";

const PARTS = ["element", "wall", "opening", "extension", "wing", "ground"] as const;
const isPart = (kind: string): kind is (typeof PARTS)[number] => (PARTS as readonly string[]).includes(kind);

/** Where north is for the sun: until it's set, up the plot, so turning the house turns it in the light. */
const northOf = (site: Site | undefined) => site?.north ?? (site?.place?.turn ? 360 - site.place.turn : undefined);

/** The same object until something in it changes: the viewer is told of every change to the session. */
let inside: NonNullable<ViewerState["inside"]> | null = null;
function insideState(s: ReturnType<typeof editorStores.session.getState>): ViewerState["inside"] {
  const roomId = insideOf(s);
  if (!roomId) return (inside = null);
  const next = { roomId, editable: !s.readOnly, furnitureId: s.selection?.kind === "furniture" ? s.selection.id : null, adding: insideStore.getState().adding };
  if (!inside || (Object.keys(next) as Array<keyof typeof next>).some((k) => inside![k] !== next[k])) inside = next;
  return inside;
}

/** Current store state, as the viewer needs it. */
function viewerState(): ViewerState {
  const s = editorStores.session.getState();
  const v = s.view3d;
  const d = editorStores.documents.getState();
  const plan = (s.mode === "exterior" ? d.preview?.document : null) ?? committedOrStaged(d);
  // The basement by itself is lifted out of the ground, garden and all left off.
  const underground = s.mode !== "exterior" && !!v.upTo && isBasement(plan, v.upTo);
  return {
    // An option on show is shown in 3D too. Drags on the plan aren't (3D catches up when they're committed);
    // in Exterior an extension being pulled or sized is, as it goes.
    plan: underground ? undergroundView(plan) : plan,
    problem: s.mode === "exterior" ? (d.preview?.issue?.message ?? null) : null,
    upTo: v.upTo,
    display: { roof: v.display.roof, cutaway: v.display.cutaway, dimensions: v.display.dimensions, landscape: v.display.landscape && !underground, furniture: v.display.furniture, site: editorStores.project.getState().site },
    appearance: editorStores.project.getState().appearance ?? DEFAULT_APPEARANCE,
    lighting: insideOf(s) ? insideStore.getState().light : v.lighting,
    shadows: v.shadows,
    sunAzimuth: v.sunAzimuth,
    north: northOf(editorStores.project.getState().site),
    ground: v.ground,
    sky: v.sky,
    selectedRoomId: s.selection?.kind === "room" ? s.selection.id : null,
    editParts: s.mode === "exterior" && !s.readOnly,
    selectedPart: s.selection && isPart(s.selection.kind) ? { kind: s.selection.kind, id: s.selection.id } : null,
    drawing: s.mode === "exterior" && drawStore.getState().drawing,
    inside: insideState(s),
    stepIn: s.mode === "interior" && !v.split && insideOf(s) === null,
    placing: s.mode === "exterior" && placingStore.getState().placing ? placingStore.getState() : null,
  };
}

/**
 * Hosts the three.js viewer and keeps it in step with the plan, the
 * project's appearance and the 3D view settings. Clicking a floor selects
 * that room everywhere, and in Inside goes into it; in Exterior, clicks pick outside walls and porches,
 * chimneys and dormers, which drag along the walls.
 */
export default function ThreeView({ active }: { active: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const viewer = useRef<HouseViewer | null>(null);
  // While the plan is shown instead, the viewer waits: it catches up when it's shown again.
  const shown = useRef(active);
  const [failed, setFailed] = useState<string | null>(null);
  const camera = useSessionState((s) => s.view3d.camera);
  const cameraKey = useSessionState((s) => s.view3d.cameraKey);
  const interiorRoomId = useSessionState((s) => s.view3d.interiorRoomId);
  const panelOpen = useSessionState((s) => s.view3d.panelOpen);
  const phone = usePhoneLayout();
  const outside = useSessionState((s) => s.mode === "exterior");
  const inRoom = useSessionState((s) => insideOf(s) !== null);
  // What a screen reader hears instead of the picture.
  const summary = useDocumentState((s) => {
    const a = assessHouse(s.history.present);
    return `A ${storeysWord(a.storeys ?? 1)} house of ${Math.round(houseArea(a))} m², with ${a.bedrooms} bedroom${a.bedrooms === 1 ? "" : "s"} and ${a.bathrooms} bathroom${a.bathrooms === 1 ? "" : "s"}, in 3D.`;
  });

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let v: HouseViewer;
    try {
      v = new HouseViewer(el, {
        select(pick) {
          const plan = editor.current();
          if (pick?.kind === "element") return pickElement(plan, pick.id);
          if (pick?.kind === "wall") return pickWall(plan, pick.id);
          if (pick?.kind === "opening") return pickOpening(plan, pick.id);
          if (pick?.kind === "extension") return pickExtension(pick.id);
          if (pick?.kind === "ground") return pickGround(pick.id);
          if (pick?.kind === "wing") return pickWing(plan, pick.id);
          // In Inside a click on a room goes into it; elsewhere it's picked on the plan too, on its own floor.
          const s = editorStores.session.getState();
          if (pick && s.mode === "interior" && !s.view3d.split && s.view3d.camera !== "walk") return enterRoom(pick.id);
          const level = pick ? levelOf(plan, pick.id) : undefined;
          if (level) editor.setActiveLevel(level.id);
          editor.select(pick ? { kind: "room", id: pick.id } : null);
        },
        check: checkPart,
        commit(change) {
          const why = commitPart(change);
          if (why) editor.notify("info", why);
        },
        tryExtension: (id, changes) => void editor.preview({ type: "updateExtension", extensionId: id, changes }),
        settleExtension: (keep) => void (keep ? editor.commitPreview() : editor.cancelPreview()),
        copyExtension(id) {
          const why = copyExtension(id);
          if (why) editor.notify("info", why);
        },
        removeExtension: (id) => void editor.dispatch({ type: "deleteExtension", extensionId: id }),
        tryGround: (id, changes) => void editor.preview({ type: "updateGround", groundId: id, changes }),
        copyGround(id) {
          const why = copyGround(id);
          if (why) editor.notify("info", why);
        },
        removeGround: (id) => void editor.dispatch({ type: "deleteGround", groundId: id }),
        placeOver,
        placeAt,
        drawn: setSketch,
        inside: {
          pickFurniture: pickInside,
          touch: showPart,
          enter: enterRoom,
          move: (furnitureId, position, rotation) => editor.dispatch({ type: "updateFurniture", furnitureId, changes: { position, rotation } }).ok,
          add: putDown,
        },
      });
    } catch (error) {
      // No WebGL (old browser, disabled GPU): explain rather than break the editor.
      queueMicrotask(() => setFailed((error as Error).message || "WebGL isn't available."));
      return;
    }
    viewer.current = v;
    v.update(viewerState());
    registerViewer(v);
    // The house is built again at each step of a pull, so steps are drawn at most once a frame, and
    // on a slow machine with as long between them as one takes, to keep the pointer moving freely.
    let pending = 0;
    let took = 0;
    let done = 0;
    const draw = () => {
      pending = 0;
      const start = performance.now();
      v.update(viewerState());
      done = performance.now();
      took = done - start;
    };
    const step = () => {
      if (performance.now() - done >= Math.min(took, 250)) draw();
      else pending = requestAnimationFrame(step);
    };
    const sync = () => {
      if (!shown.current) return;
      if (editorStores.documents.getState().preview) pending ||= requestAnimationFrame(step);
      else {
        cancelAnimationFrame(pending);
        pending = 0;
        v.update(viewerState());
      }
    };
    const unsubscribe = [editorStores.documents.subscribe(sync), editorStores.session.subscribe(sync), editorStores.project.subscribe(sync), drawStore.subscribe(sync), placingStore.subscribe(sync), insideStore.subscribe(sync)];
    const observer = new ResizeObserver(() => v.resize());
    observer.observe(el);
    return () => {
      cancelAnimationFrame(pending);
      unsubscribe.forEach((u) => u());
      observer.disconnect();
      registerViewer(null);
      viewer.current = null;
      v.dispose();
    };
  }, []);

  useEffect(() => {
    shown.current = active;
    viewer.current?.setActive(active);
    if (active) {
      viewer.current?.update(viewerState());
      viewer.current?.resize();
    }
  }, [active]);

  useEffect(() => {
    if (!outside || phone) return;
    // The house fills the screen: it's centred between the bar over it and the one under it, before the camera is placed.
    const height = (selector: string) => document.querySelector<HTMLElement>(selector)?.getBoundingClientRect().height ?? 0;
    viewer.current?.setInsets(0, 0, height(".top-bar"), height("[data-testid=add-outside]"));
  }, [outside, phone]);

  useEffect(() => {
    viewer.current?.setCamera(camera, interiorRoomId);
  }, [camera, cameraKey, interiorRoomId]);

  useEffect(() => {
    // The settings panel floats over the left of the view: keep the house clear of it, measured as laid out
    // (its right edge plus the gutter). On phones it sits along the bottom instead.
    if (outside && !phone) return;
    if (phone) {
      viewer.current?.setInsets(0, 0);
      return;
    }
    const frame = requestAnimationFrame(() => {
      const panel = document.querySelector<HTMLElement>("[data-testid=present-panel]");
      const box = host.current?.getBoundingClientRect();
      const edge = panel?.getBoundingClientRect();
      const gutter = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--gutter")) || 24;
      // So does what's beside it on the right, such as the design's summary in Finish or a room's panel in Inside.
      const beside = document.querySelector<HTMLElement>(inRoom ? ".right-stack > .inspector-card" : "[data-testid=review-panel]")?.getBoundingClientRect();
      const left = panelOpen && box && edge?.width ? Math.max(0, edge.right - box.left + gutter) : 0;
      const right = box && beside?.width ? Math.max(0, box.right - beside.left + gutter) : 0;
      viewer.current?.setInsets(left, right);
    });
    return () => cancelAnimationFrame(frame);
  }, [panelOpen, phone, outside, active, inRoom]);

  if (failed) {
    return (
      <div className="three-host three-failed" role="alert" data-testid="three-unavailable">
        <strong>3D isn&rsquo;t available in this browser</strong>
        <span>It needs a newer browser, or graphics acceleration turned on in your browser&rsquo;s settings.</span>
        <button type="button" className="btn btn-secondary" onClick={() => editor.setShow3d(false)} data-testid="three-back-to-plan">
          Show the plan
        </button>
      </div>
    );
  }
  return <div ref={host} className="three-host" data-testid="three-view" aria-label={`${summary} Drag to orbit, scroll to zoom; in Walk and inside a room, use the arrow or WASD keys.`} role="img" />;
}
