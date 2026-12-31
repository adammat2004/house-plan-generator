"use client";

import { useRef, useState } from "react";
import { extensionParts, extensionWallIds, openWingsOf } from "@/domain/exterior/extensions";
import { ELEMENT_LABEL, EXTERIOR_FINISH_LABEL, GROUND_LABEL, GROUND_SURFACE_LABEL, SECTION_ROOF_LABEL, WINDOW_STYLE_LABEL, WINDOW_STYLES } from "@/domain/exterior/catalog";
import { groundsOf, groundSurface } from "@/domain/exterior/grounds";
import { LIMITS } from "@/domain/plan/defaults";
import { describeEntity } from "@/domain/commands";
import type { ExteriorElement, Id, Level, NewGround, PlanDocument } from "@/domain/plan/types";
import { Button, Segmented, SegmentedControl, Toggle } from "@/components/ui/controls";
import { ArrowLeftIcon, ChevronDownIcon, DrawIcon, PlusIcon, TrashIcon } from "@/components/ui/icons";
import { editor, useDocumentState, useProjectState, useSessionState } from "../../state/editor";
import { elementName, extensionName, wingName, outsideOf, outsideWall, type OutsideWall } from "../../state/outside";
import { activeLevelOf, workingDocument } from "../../state/stores";
import { ElementSettings, WallExterior } from "../inspector/ExteriorSection";
import { usePhoneLayout } from "../shell/phone";
import { ExteriorLook } from "../present/ExteriorLook";
import { OpeningInspector } from "../inspector/OpeningInspector";
import { addExtensionOutside, addGround, addOpeningOutside, addStorey, dormerShowsAt, drawnGrounds, pickElement, pickExtension, pickGround, pickWall, pickWing, removeStorey } from "./outsideParts";
import { setDrawing, useDrawing } from "./drawOnHouse";
import { OutsideArt } from "./outsideArt";
import { placeAt, placeOver, placingStore, startPlacing, stopPlacing, usePlacing, type AddKind } from "./placing";
import { houseAxes } from "../../rendering/three/extensionDrag";
import { reveal3d } from "../../rendering/three/registry";
import { GroundSettings } from "./GroundSettings";
import { ExtensionSettings, WingSettings } from "./SectionSettings";

/**
 * Outside's panel, beside the house. With nothing picked it's what can be
 * added and the look of the whole house, one tab each. With something
 * picked it's that thing's settings alone, and a way back. On a phone it's a
 * sheet under the house, folded to one line until it's opened; where the
 * plan is read-only it holds the house's look alone, since the rest is edits
 * to the plan.
 */
export function ExteriorPanel() {
  // The plan as it is, following an extension as it's pulled or sized.
  const plan = useDocumentState(workingDocument);
  const selection = useSessionState((s) => s.selection);
  const phone = usePhoneLayout();
  const readOnly = useSessionState((s) => s.readOnly);
  const { placing } = usePlacing();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"add" | "style">("add");
  const picked = readOnly ? null : pickedSettings(plan, selection);
  // While something is being put down, a phone's sheet leaves the house clear.
  const showing = !phone || (open && !placing);
  return (
    <aside className={`side-panel exterior-panel${phone ? " is-sheet" : ""}`} aria-label="Outside of your house" data-testid="exterior-panel">
      {phone && (
        <button type="button" className="sheet-toggle" aria-expanded={showing} onClick={() => setOpen(!open)} data-testid="exterior-sheet-toggle">
          <strong>{picked?.title ?? (readOnly ? "Style" : "Add and style")}</strong>
          <span className="tree-meta">{showing ? "Close" : "Open"}</span>
          <ChevronDownIcon width={18} height={18} />
        </button>
      )}
      {showing &&
        (picked ? (
          <>
            <button type="button" className="panel-back" onClick={() => editor.select(null)} data-testid="outside-back">
              <ArrowLeftIcon width={16} height={16} /> Whole house
            </button>
            {picked.settings}
          </>
        ) : readOnly ? (
          <HouseStyle />
        ) : (
          <>
            <div className="outside-tabs">
              <SegmentedControl
                label="Outside of your house"
                value={tab}
                options={[
                  { value: "add", label: "Add" },
                  { value: "style", label: "Style" },
                ]}
                onChange={(t) => {
                  stopPlacing();
                  setTab(t);
                }}
                testIdPrefix="outside-tab"
              />
            </div>
            {tab === "add" ? <AddPanel plan={plan} /> : <HouseStyle />}
          </>
        ))}
    </aside>
  );
}

/** The settings of what's picked, and its name; null for the whole house. */
function pickedSettings(plan: PlanDocument, selection: { kind: string; id: Id } | null) {
  if (!selection) return null;
  const ground = plan.levels[0];
  const { kind, id } = selection;
  if (kind === "element") {
    const level = plan.levels.find((l) => l.elements?.[id]);
    const element = level?.elements?.[id];
    if (!element) return null;
    return { title: elementName(element), settings: <PickedElement key={id} plan={plan} element={element} /> };
  }
  if (kind === "opening") {
    const level = plan.levels.find((l) => l.openings[id]);
    const opening = level?.openings[id];
    if (!level || !opening) return null;
    return {
      title: opening.kind === "door" ? "Door" : "Window",
      settings: (
        <div className="exterior-opening" data-testid="opening-settings">
          <OpeningInspector level={level} opening={opening} />
          <OnWall plan={plan} wallId={opening.wallId} kind={opening.kind} />
        </div>
      ),
    };
  }
  if (kind === "extension") {
    const x = extensionParts(ground).find((e) => e.extension.id === id);
    return x ? { title: extensionName(ground, id), settings: <ExtensionSettings key={id} level={ground} x={x} /> } : null;
  }
  if (kind === "wing") {
    const wing = openWingsOf(plan.levels).find((w) => w.wing.wallId === id);
    return wing ? { title: wingName(plan, id), settings: <WingSettings key={id} plan={plan} level={wing.level} wing={wing.wing} /> } : null;
  }
  if (kind === "ground") {
    const garden = ground.grounds?.[id];
    return garden ? { title: GROUND_LABEL[garden.kind], settings: <GroundSettings key={id} plan={plan} level={ground} ground={garden} /> } : null;
  }
  const wall = kind === "wall" ? outsideWall(plan, id) : null;
  return wall ? { title: wall.name, settings: <WallSettings wall={wall} plan={plan} /> } : null;
}

type Tile = { kind: AddKind; label: string };

const GROUPS: ReadonlyArray<{ title: string; tiles: readonly Tile[] }> = [
  {
    title: "On the house",
    tiles: [
      { kind: "window", label: "Window" },
      { kind: "door", label: "Door" },
      { kind: "balcony", label: ELEMENT_LABEL.balcony },
      { kind: "porch", label: ELEMENT_LABEL.porch },
      { kind: "dormer", label: ELEMENT_LABEL.dormer },
      { kind: "chimney", label: ELEMENT_LABEL.chimney },
    ],
  },
  {
    title: "More space",
    tiles: [
      { kind: "extension", label: "Extension" },
      { kind: "garage", label: GROUND_LABEL.garage },
    ],
  },
  {
    title: "In the garden",
    tiles: [
      { kind: "patio", label: GROUND_LABEL.patio },
      { kind: "driveway", label: GROUND_LABEL.driveway },
    ],
  },
];

/** What can be added: pick one, then click where it goes. Then the storeys, a pen to mark a spot, and everything the house has already. */
function AddPanel({ plan }: { plan: PlanDocument }) {
  const drawing = useDrawing();
  const storeys = plan.levels.length;
  const say = (why: string | null) => void (why && editor.notify("info", why));
  return (
    <section className="panel-section add-outside" data-testid="add-outside">
      <div>
        <h2 className="panel-title">Add to your house</h2>
        <p className="field-hint">Pick something, then click where you want it.</p>
      </div>
      {GROUPS.map((g) => (
        <div className="panel-group" key={g.title}>
          <h3 className="detail-heading">{g.title}</h3>
          <div className="add-tiles">
            {g.tiles.map((t) => (
              <AddTile key={t.kind} {...t} />
            ))}
          </div>
        </div>
      ))}
      <div className="storeys" role="group" aria-label="Storeys" data-testid="storeys">
        <h3 className="detail-heading">Storeys</h3>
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
      <button
        type="button"
        className={`draw-part${drawing ? " is-active" : ""}`}
        aria-pressed={drawing}
        onClick={() => {
          stopPlacing();
          setDrawing(!drawing);
        }}
        data-testid="draw-on-house"
      >
        <DrawIcon width={20} height={20} />
        <span>
          <strong>Draw it on the house</strong>
          <small>Mark a spot, then choose what goes there or ask for it</small>
        </span>
      </button>
      <OutsideList plan={plan} />
    </section>
  );
}

/** How far a press moves before it's a drag. */
const DRAG = 6;

/** One thing to add. A click picks it up to put down on the house; a drag carries it there. */
function AddTile({ kind, label }: Tile) {
  const { placing } = usePlacing();
  const press = useRef<{ x: number; y: number; carrying: boolean } | null>(null);
  /** Set when a drag ends, so the click that follows doesn't pick it up again. */
  const dropped = useRef(false);
  const end = (drop: { x: number; y: number } | null) => {
    const p = press.current;
    press.current = null;
    if (!p?.carrying) return;
    dropped.current = true;
    if (!drop || placingStore.getState().placing !== kind) return stopPlacing();
    placeAt(drop.x, drop.y);
    const { problem } = placingStore.getState();
    // Let go where it can't be: it isn't left in hand.
    if (problem) editor.notify("info", problem);
    if (placingStore.getState().placing) stopPlacing();
  };
  return (
    <button
      type="button"
      className={`add-tile${placing === kind ? " is-active" : ""}`}
      aria-pressed={placing === kind}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        dropped.current = false;
        press.current = { x: e.clientX, y: e.clientY, carrying: false };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const p = press.current;
        if (!p) return;
        if (!p.carrying) {
          if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < DRAG) return;
          p.carrying = true;
          if (placingStore.getState().placing !== kind) startPlacing(kind);
        }
        placeOver(e.clientX, e.clientY);
      }}
      onPointerUp={(e) => end({ x: e.clientX, y: e.clientY })}
      onPointerCancel={() => end(null)}
      onClick={() => {
        if (dropped.current) dropped.current = false;
        else startPlacing(kind);
      }}
      data-testid={`add-outside-${kind}`}
    >
      <OutsideArt kind={kind} />
      {label}
    </button>
  );
}

/** Everything the house has outside, floor by floor, then what's in the garden: another way to pick something than clicking it on the house. */
function OutsideList({ plan }: { plan: PlanDocument }) {
  const floors = outsideOf(plan);
  const ground = plan.levels[0];
  const extensions = extensionParts(ground);
  const wings = openWingsOf(plan.levels);
  const ofExtension = extensionWallIds(ground);
  const houseFinish = useProjectState((s) => s.appearance?.exterior);
  const finishOf = (w: OutsideWall) => {
    const f = activeLevelOf(plan, w.levelId).walls[w.wallId]?.finish;
    return f ? EXTERIOR_FINISH_LABEL[f] : houseFinish ? EXTERIOR_FINISH_LABEL[houseFinish] : "";
  };
  return (
    <details className="outside-tree" data-testid="outside-list">
      <summary>
        Everything on the house <ChevronDownIcon width={16} height={16} />
      </summary>
      <ul>
        {floors.map((floor) => (
          <li key={floor.level.id}>
            {floor.label && <h3 className="tree-floor">{floor.label}</h3>}
            <ul>
              {floor.walls.filter((w) => !ofExtension.has(w.wallId)).map((w) => (
                <li key={w.wallId}>
                  <button
                    type="button"
                    className="tree-row"
                    onClick={() => pickWall(plan, w.wallId)}
                    data-testid="outside-wall"
                  >
                    <span>{w.name}</span>
                    <span className="tree-meta">{finishOf(w)}</span>
                  </button>
                  {w.elements.length > 0 && (
                    <ul>
                      {w.elements.map((e) => (
                        <li key={e.id}>
                          <button
                            type="button"
                            className="tree-row is-child"
                            onClick={() => pickElement(plan, e.id)}
                            data-testid="outside-element"
                          >
                            <span>{elementName(e)}</span>
                            <span className="tree-meta">{e.kind === "dormer" && !dormerShowsAt(e) ? "Not showing" : "roof" in e ? (e.roof === "gabled" ? "Gabled" : "Flat") : `${e.width.toFixed(1)} m`}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
              {wings
                .filter((w) => w.level.id === floor.level.id)
                .map(({ wing: w }) => {
                  const own = floor.level.wingRoofs?.[w.wallId];
                  return (
                    <li key={`wing-${w.wallId}`}>
                      <button type="button" className="tree-row" onClick={() => pickWing(plan, w.wallId)} data-testid="outside-wing">
                        <span>{wingName(plan, w.wallId)}</span>
                        <span className="tree-meta">{own ? `${SECTION_ROOF_LABEL[own.form]} roof` : "Main roof"}</span>
                      </button>
                    </li>
                  );
                })}
              {floor.level.id === ground.id &&
                extensions.map((x) => (
                  <li key={x.extension.id}>
                    <button type="button" className="tree-row" onClick={() => pickExtension(x.extension.id)} data-testid="outside-extension">
                      <span>{extensionName(ground, x.extension.id)}</span>
                      <span className="tree-meta">{SECTION_ROOF_LABEL[x.extension.roof.form]} roof</span>
                    </button>
                    <ul>
                      {[x.frontWallId, x.sideAId, x.sideBId].map((id, i) => (
                        <li key={id}>
                          <button type="button" className="tree-row is-child" onClick={() => pickWall(plan, id)} data-testid="outside-extension-wall">
                            <span>{["Front wall", "Left wall", "Right wall"][i]}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
            </ul>
          </li>
        ))}
        <GardenRows level={ground} />
      </ul>
    </details>
  );
}

/** The patios, driveways and garages in the garden, and the terrace and drives it's drawn with until the plan has its own. */
function GardenRows({ level }: { level: Level }) {
  // The plot decides where the garden's own terrace and drives reach.
  useProjectState((s) => s.site);
  const own = groundsOf(level);
  const drawn = drawnGrounds(level);
  if (!own.length && !drawn.patio && !drawn.driveways.length) return null;
  const adopt = (ground: NewGround) => {
    const why = addGround(ground);
    if (why) editor.notify("info", why);
  };
  return (
    <li>
      <h3 className="tree-floor">Garden</h3>
      <ul data-testid="outside-garden">
        {own.map((g) => {
          const surface = groundSurface(g);
          return (
            <li key={g.id}>
              <button type="button" className="tree-row" onClick={() => {
                  pickGround(g.id);
                  reveal3d();
                }} data-testid="outside-ground">
                <span>{describeEntity(level, g.id)}</span>
                <span className="tree-meta">{surface ? GROUND_SURFACE_LABEL[surface] : `${g.width.toFixed(1)} × ${g.depth.toFixed(1)} m`}</span>
              </button>
            </li>
          );
        })}
        {drawn.patio && <DrawnRow name="Terrace" onEdit={() => adopt(drawn.patio!)} onRemove={() => editor.dispatch({ type: "setBareGarden", part: "patio", bare: true })} testId="outside-terrace" />}
        {drawn.driveways.length > 0 && (
          <DrawnRow name={drawn.driveways.length > 1 ? "Drives" : "Drive"} onEdit={() => adopt(drawn.driveways[0])} onRemove={() => editor.dispatch({ type: "setBareGarden", part: "driveway", bare: true })} testId="outside-drive" />
        )}
      </ul>
    </li>
  );
}

/** Something the garden is drawn with on its own: picking it makes it one to move and size. */
function DrawnRow({ name, onEdit, onRemove, testId }: { name: string; onEdit: () => void; onRemove: () => void; testId: string }) {
  return (
    <li className="drawn-row">
      <button type="button" className="tree-row" onClick={onEdit} data-testid={testId}>
        <span>{name}</span>
        <span className="tree-meta">Click to change</span>
      </button>
      <button type="button" className="drawn-remove" aria-label={`Remove the ${name.toLowerCase()}`} title={`Remove the ${name.toLowerCase()}`} onClick={onRemove} data-testid={`${testId}-remove`}>
        <TrashIcon width={16} height={16} />
      </button>
    </li>
  );
}

function HouseStyle() {
  const readOnly = useSessionState((s) => s.readOnly);
  return (
    <section className="panel-section">
      <div>
        <h2 className="panel-title">Style</h2>
        <p className="field-hint">The look of the whole house.{readOnly ? "" : " To change one wall, click it on the house."}</p>
      </div>
      <ExteriorLook />
    </section>
  );
}

/** A porch, chimney, dormer or balcony on its own. */
function PickedElement({ plan, element }: { plan: PlanDocument; element: ExteriorElement }) {
  return (
    <section className="panel-section">
      <div>
        <h2 className="panel-title">{elementName(element)}</h2>
        <p className="field-hint">Drag it along the house to move it.</p>
      </div>
      <ElementSettings element={element} />
      <OnWall plan={plan} wallId={element.wallId} kind={element.kind} />
    </section>
  );
}

/** Under something on a wall: another like it, and the wall itself. */
function OnWall({ plan, wallId, kind }: { plan: PlanDocument; wallId: Id; kind: AddKind }) {
  const wall = outsideWall(plan, wallId);
  return (
    <div className="button-row">
      <Button onClick={() => startPlacing(kind)} data-testid="add-another">
        <PlusIcon width={16} height={16} /> Add another
      </Button>
      {wall && (
        <Button variant="ghost" onClick={() => pickWall(plan, wallId)} data-testid="to-wall">
          {wall.name}
        </Button>
      )}
    </div>
  );
}

const FACES: Record<string, string> = { north: "north", south: "south", east: "east", west: "west" };

function WallSettings({ wall, plan }: { wall: OutsideWall & { floorLabel: string | null }; plan: PlanDocument }) {
  const index = plan.levels.findIndex((l) => l.id === wall.levelId);
  const level = plan.levels[index];
  const windows = Object.values(level.openings).filter((o) => o.wallId === wall.wallId && o.kind === "window");
  const styles = new Set(windows.map((w) => (w.kind === "window" ? (w.style ?? "casement") : "casement")));
  const style = styles.size === 1 ? [...styles][0] : null;
  const shutters = windows.length > 0 && windows.every((w) => w.kind === "window" && w.shutters);
  const setWindows = (changes: Record<string, unknown>) => editor.dispatchAll(windows.map((w) => ({ type: "updateOpening" as const, openingId: w.id, changes })));
  return (
    <section className="panel-section" data-testid="wall-settings">
      <div>
        <h2 className="panel-title">{wall.name}</h2>
        <p className="field-hint">
          {wall.floorLabel ?? "Ground floor"} · faces {FACES[wall.side]} · {wall.length.toFixed(1)} m
        </p>
      </div>
      <WallExterior level={level} wallId={wall.wallId} ground={index === 0} top={index === plan.levels.length - 1} onPick={(id) => pickElement(plan, id)} />
      <div className="button-row">
        {(["window", "door"] as const).map((kind) => (
          <Button
            key={kind}
            onClick={() => {
              const why = addOpeningOutside(kind, wall.wallId);
              if (why) editor.notify("info", why);
            }}
            data-testid={`wall-add-${kind}`}
          >
            Add {kind}
          </Button>
        ))}
        {index === 0 && houseAxes(level).has(wall.wallId) && (
          <Button
            onClick={() => {
              const why = addExtensionOutside(wall.wallId);
              if (why) editor.notify("info", why);
            }}
            data-testid="wall-add-extension"
          >
            Add extension
          </Button>
        )}
      </div>
      {windows.length > 0 && (
        <div className="panel-group">
          <h3 className="detail-heading">
            Windows on this wall <span className="tree-meta">{windows.length}</span>
          </h3>
          <Segmented
            label="Glazing"
            value={style ?? ""}
            options={WINDOW_STYLES.map((s) => ({ value: s, label: WINDOW_STYLE_LABEL[s] }))}
            onChange={(s) => setWindows({ style: s === "casement" ? null : s })}
          />
          <Toggle label="Shutters" checked={shutters} testId="wall-shutters" onChange={() => setWindows({ shutters: shutters ? null : true })} />
        </div>
      )}
    </section>
  );
}

