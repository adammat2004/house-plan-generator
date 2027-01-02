"use client";

import { useRef, useState, type ReactNode } from "react";
import { extensionParts, extensionStoreys, extensionWallIds, openWingsOf, storeysOf, wholeExtension } from "@/domain/exterior/extensions";
import { storeyName } from "@/domain/plan/levels";
import { ELEMENT_LABEL, EXTERIOR_FINISH_LABEL, GROUND_LABEL, GROUND_SURFACE_LABEL, inRoof, SECTION_ROOF_LABEL, WINDOW_STYLE_LABEL, WINDOW_STYLES } from "@/domain/exterior/catalog";
import { groundsOf, groundStyleName, groundSurface } from "@/domain/exterior/grounds";
import { LIMITS } from "@/domain/plan/defaults";
import { describeEntity } from "@/domain/commands";
import type { ExteriorElement, GroundKind, Id, Level, NewGround, PlanDocument } from "@/domain/plan/types";
import { Button, Segmented, SegmentedControl, Toggle } from "@/components/ui/controls";
import { ChevronDownIcon, CloseIcon, DrawIcon, HouseMark, LayersIcon, PlotIcon, PlusIcon, TrashIcon } from "@/components/ui/icons";
import { editor, useDocumentState, useProjectState, useSessionState } from "../../state/editor";
import { elementName, extensionName, wingName, outsideOf, outsideWall, type OutsideWall } from "../../state/outside";
import { activeLevelOf, workingDocument } from "../../state/stores";
import { ElementSettings, WallExterior } from "../inspector/ExteriorSection";
import { usePhoneLayout } from "../shell/phone";
import { ExteriorLook } from "../present/ExteriorLook";
import { OpeningInspector } from "../inspector/OpeningInspector";
import { addExtensionOutside, addGround, addOpeningOutside, addStorey, showsOnRoof, drawnGrounds, pickElement, pickExtension, pickGround, pickWall, pickWing, removeStorey } from "./outsideParts";
import { setDrawing, useDrawing } from "./drawOnHouse";
import { OutsideArt } from "./outsideArt";
import { placeAt, placeOver, placingStore, startPlacing, stopPlacing, usePlacing, type AddKind } from "./placing";
import { houseAxes } from "../../rendering/three/extensionDrag";
import { reveal3d } from "../../rendering/three/registry";
import { GroundSettings } from "./GroundSettings";
import { PlotSettings } from "./PlotSettings";
import { ExtensionSettings, WingSettings } from "./SectionSettings";

/**
 * Outside's controls. On a computer the house fills the screen: one bar at
 * the foot holds everything that can be added and the box to ask in (`ask`),
 * and a panel floats at the right only while something is picked, or while the
 * house's look or the list of what it has is open. On a phone it's a sheet
 * under the house, folded to one line until it's opened; the plan is
 * read-only there, so it holds the house's look alone.
 */
export function ExteriorPanel({ ask }: { ask: ReactNode }) {
  // The plan as it is, following an extension as it's pulled or sized.
  const plan = useDocumentState(workingDocument);
  const selection = useSessionState((s) => s.selection);
  const phone = usePhoneLayout();
  const readOnly = useSessionState((s) => s.readOnly);
  const { placing } = usePlacing();
  const drawing = useDrawing();
  const [open, setOpen] = useState<OutsidePanel | null>(null);
  const [picking, setGroup] = useState<Group>("house");
  // Something being put down keeps its own tile on show, wherever it was asked for.
  const group = GROUPS.find((g) => TILES[g].some((t) => t.kind === placing)) ?? picking;
  if (phone || readOnly) return <StyleSheet />;
  const picked = pickedSettings(plan, selection);
  // While something is being put down, nothing lies over the house but the bar.
  const showing = !placing && !drawing && (picked || open);
  const close = () => {
    editor.select(null);
    setOpen(null);
  };
  const toggle = (panel: OutsidePanel) => {
    stopPlacing();
    setDrawing(false);
    const shut = open === panel && !picked;
    close();
    if (!shut) setOpen(panel);
  };
  return (
    <>
      {showing && (
        <aside className="side-panel exterior-panel" aria-label="Outside of your house" data-chrome="right" data-testid="exterior-panel">
          <button type="button" className="panel-back" onClick={close} data-testid="outside-back">
            <CloseIcon width={16} height={16} /> Close
          </button>
          {picked ? picked.settings : open === "style" ? <HouseStyle /> : open === "plot" ? <PlotSettings /> : <OutsideList plan={plan} />}
        </aside>
      )}
      <section className="outside-dock floating" aria-label="Add to your house" data-chrome="bottom" data-testid="add-outside">
        <SegmentedControl
          label="What to add"
          className="dock-groups"
          value={group}
          options={GROUPS.map((g) => ({ value: g, label: GROUP_LABEL[g] }))}
          onChange={(g) => {
            stopPlacing();
            setGroup(g);
          }}
          testIdPrefix="add-group"
        />
        <div className="dock-parts">
          <div className="add-tiles" role="group" aria-label="Pick something, then click where you want it">
            {TILES[group].map((t) => (
              <AddTile key={t.kind} {...t} />
            ))}
          </div>
          <Storeys storeys={plan.levels.length} />
        </div>
        <div className="dock-foot">
          <div className="dock-ask">{ask}</div>
          <div className="dock-more">
            <button
              type="button"
              className={drawing ? "is-active" : undefined}
              aria-pressed={drawing}
              data-tooltip="Mark a spot on a wall, then choose what goes there"
              data-tooltip-side="top"
              onClick={() => {
                stopPlacing();
                setDrawing(!drawing);
              }}
              data-testid="draw-on-house"
            >
              <DrawIcon width={18} height={18} /> Draw
            </button>
            <button type="button" className={open === "style" && showing && !picked ? "is-active" : undefined} aria-pressed={open === "style" && !picked} onClick={() => toggle("style")} data-testid="outside-tab-style">
              <HouseMark width={18} height={18} /> Style
            </button>
            <button type="button" className={open === "plot" && showing && !picked ? "is-active" : undefined} aria-pressed={open === "plot" && !picked} onClick={() => toggle("plot")} data-tooltip="Turn the house, and move the street, garden and boundaries" data-tooltip-side="top" data-testid="outside-tab-plot">
              <PlotIcon width={18} height={18} /> Plot
            </button>
            <button type="button" className={open === "list" && showing && !picked ? "is-active" : undefined} aria-pressed={open === "list" && !picked} onClick={() => toggle("list")} data-tooltip="Everything on the house" data-tooltip-side="top" data-testid="outside-tab-list">
              <LayersIcon width={18} height={18} /> List
            </button>
          </div>
        </div>
      </section>
    </>
  );
}

/** What the panel at the right can hold with nothing picked: the look of the whole house, how it lies on its plot, or a list of everything on it. */
type OutsidePanel = "style" | "plot" | "list";

/** A phone's sheet: the house's look, folded to a line until it's opened. */
function StyleSheet() {
  const phone = usePhoneLayout();
  const [open, setOpen] = useState(false);
  const showing = !phone || open;
  return (
    <aside className={`side-panel exterior-panel${phone ? " is-sheet" : ""}`} aria-label="Outside of your house" data-testid="exterior-panel">
      {phone && (
        <button type="button" className="sheet-toggle" aria-expanded={showing} onClick={() => setOpen(!open)} data-testid="exterior-sheet-toggle">
          <strong>Style</strong>
          <span className="tree-meta">{showing ? "Close" : "Open"}</span>
          <ChevronDownIcon width={18} height={18} />
        </button>
      )}
      {showing && <HouseStyle />}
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
    const x = wholeExtension(plan, id);
    return x ? { title: extensionName(ground, id), settings: <ExtensionSettings key={id} plan={plan} x={x} /> } : null;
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

const ground = (kind: GroundKind): Tile => ({ kind, label: GROUND_LABEL[kind] });

/** What can be added, a kind at a time. */
type Group = "house" | "rooms" | "garden" | "leisure";
const GROUP_LABEL: Record<Group, string> = { house: "On the house", rooms: "More space", garden: "Garden", leisure: "Pool and leisure" };
const TILES: Record<Group, readonly Tile[]> = {
  house: [
    { kind: "window", label: "Window" },
    { kind: "door", label: "Door" },
    { kind: "glass_doors", label: "Glass doors" },
    { kind: "glass_wall", label: "Glass wall" },
    { kind: "balcony", label: ELEMENT_LABEL.balcony },
    { kind: "porch", label: ELEMENT_LABEL.porch },
    { kind: "dormer", label: ELEMENT_LABEL.dormer },
    { kind: "chimney", label: ELEMENT_LABEL.chimney },
    { kind: "rooflight", label: ELEMENT_LABEL.rooflight },
    { kind: "solar", label: ELEMENT_LABEL.solar },
  ],
  rooms: [{ kind: "extension", label: "Extension" }, ground("garage"), ground("carport"), ground("garden_room")],
  garden: [ground("patio"), ground("driveway"), ground("pergola"), ground("tree"), ground("flower_bed"), ground("garden_wall"), ground("gates"), ground("fountain")],
  leisure: [ground("pool"), ground("hot_tub"), ground("outdoor_kitchen"), ground("fire_pit"), ground("court")],
};
const GROUPS = Object.keys(TILES) as Group[];

function Storeys({ storeys }: { storeys: number }) {
  const say = (why: string | null) => void (why && editor.notify("info", why));
  return (
    <div className="storeys" role="group" aria-label="Storeys" data-testid="storeys">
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
      <span aria-hidden>Storeys</span>
    </div>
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
  const ofExtension = new Set(plan.levels.flatMap((l) => [...extensionWallIds(l)]));
  const houseFinish = useProjectState((s) => s.appearance?.exterior);
  const finishOf = (w: OutsideWall) => {
    const f = activeLevelOf(plan, w.levelId).walls[w.wallId]?.finish;
    return f ? EXTERIOR_FINISH_LABEL[f] : houseFinish ? EXTERIOR_FINISH_LABEL[houseFinish] : "";
  };
  return (
    <section className="panel-section outside-tree" data-testid="outside-list">
      <h2 className="panel-title">On the house</h2>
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
                            <span className="tree-meta">{inRoof(e.kind) && !showsOnRoof(e.kind, e) ? "Not showing" : "roof" in e ? (e.roof === "gabled" ? "Gabled" : "Flat") : `${e.width.toFixed(1)} m`}</span>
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
                      <span className="tree-meta">{storeysOf(plan, x.extension.id) > 1 ? `${storeysOf(plan, x.extension.id)} storeys, ${SECTION_ROOF_LABEL[x.extension.roof.form].toLowerCase()}` : SECTION_ROOF_LABEL[x.extension.roof.form]} roof</span>
                    </button>
                    <ul>
                      {extensionStoreys(plan, x.extension.id).flatMap((s, k) => [s.frontWallId, s.sideAId, s.sideBId].map((id, i) => (
                        <li key={id}>
                          <button type="button" className="tree-row is-child" onClick={() => pickWall(plan, id)} data-testid="outside-extension-wall">
                            <span>{["Front wall", "Left wall", "Right wall"][i]}{k > 0 ? `, ${storeyName(k).toLowerCase()}` : ""}</span>
                          </button>
                        </li>
                      )))}
                    </ul>
                  </li>
                ))}
            </ul>
          </li>
        ))}
        <GardenRows level={ground} />
      </ul>
    </section>
  );
}

/** Everything in the garden, and the terrace and drives it's drawn with until the plan has its own. */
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
                <span className="tree-meta">{surface ? GROUND_SURFACE_LABEL[surface] : groundStyleName(g) ?? `${g.width.toFixed(1)} × ${g.depth.toFixed(1)} m`}</span>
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

