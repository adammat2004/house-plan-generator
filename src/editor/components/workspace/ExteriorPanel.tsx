"use client";

import { useState } from "react";
import { extensionParts, extensionWallIds, openWingsOf } from "@/domain/exterior/extensions";
import { ELEMENT_LIMITS, EXTERIOR_FINISH_LABEL, GROUND_SURFACE_LABEL, SECTION_ROOF_LABEL, WINDOW_STYLE_LABEL, WINDOW_STYLES } from "@/domain/exterior/catalog";
import { groundsOf, groundSurface } from "@/domain/exterior/grounds";
import { describeEntity } from "@/domain/commands";
import type { ElementKind, Id, Level, NewGround, PlanDocument } from "@/domain/plan/types";
import { Segmented, Toggle } from "@/components/ui/controls";
import { TrashIcon } from "@/components/ui/icons";
import { editor, editorStores, useDocumentState, useProjectState, useSessionState } from "../../state/editor";
import { elementName, extensionName, wingName, outsideOf, outsideWall, type OutsideWall } from "../../state/outside";
import { activeLevelOf, workingDocument } from "../../state/stores";
import { elementSpot, WallExterior } from "../inspector/ExteriorSection";
import { ChevronDownIcon } from "@/components/ui/icons";
import { usePhoneLayout } from "../shell/phone";
import { ExteriorLook } from "../present/ExteriorLook";
import { OpeningInspector } from "../inspector/OpeningInspector";
import { addBalconyOutside, addGround, commitPart, dormerProblem, dormerShowsAt, drawnGrounds, pickElement, pickExtension, pickGround, pickWing } from "./outsideParts";
import { reveal3d } from "../../rendering/three/registry";
import { GroundSettings } from "./GroundSettings";
import { ExtensionSettings, WingSettings } from "./SectionSettings";

/** Picks an outside wall: its floor comes on show, and the wall is selected. */
export function pickWall(plan: PlanDocument, wallId: Id) {
  const level = plan.levels.find((l) => l.walls[wallId]);
  if (!level) return;
  editor.setActiveLevel(level.id === plan.levels[0].id ? null : level.id);
  editor.select({ kind: "wall", id: wallId });
}

const pickHouse = () => editor.select(null);

/**
 * Exterior's panel, beside the house: the outside of the house as a list
 * (the whole house, then each outside wall, floor by floor, with what's on
 * it, its wings and its extensions, then what's in the garden), and the settings of what's picked. The whole house holds the roof,
 * frames, door and the house-wide facing; a wall holds its own facing, its
 * windows and its porch, chimney, dormers or balcony. On a phone it's a sheet under the
 * house, folded to one line until it's opened; where the plan is read-only it
 * holds the house-wide look alone, since the rest is edits to the plan.
 */
export function ExteriorPanel() {
  // The plan as it is, following an extension as it's pulled or sized.
  const plan = useDocumentState(workingDocument);
  const selection = useSessionState((s) => s.selection);
  const phone = usePhoneLayout();
  const readOnly = useSessionState((s) => s.readOnly);
  const [open, setOpen] = useState(false);
  const floors = outsideOf(plan);
  // A porch, chimney, dormer or balcony shows with the wall it's on.
  const pickedElement = selection?.kind === "element" ? selection.id : null;
  // A door or window shows on its own, with the wall it's in picked in the list.
  const openingLevel = selection?.kind === "opening" ? plan.levels.find((l) => l.openings[selection.id]) : undefined;
  const pickedOpening = openingLevel && selection ? openingLevel.openings[selection.id] : undefined;
  const pickedWall =
    selection?.kind === "wall" ? selection.id : pickedElement ? (plan.levels.find((l) => l.elements?.[pickedElement])?.elements?.[pickedElement]?.wallId ?? null) : (pickedOpening?.wallId ?? null);
  const wall = pickedWall ? outsideWall(plan, pickedWall) : null;
  const ground = plan.levels[0];
  const extensions = extensionParts(ground);
  const extension = selection?.kind === "extension" ? extensions.find((x) => x.extension.id === selection.id) : undefined;
  const wings = openWingsOf(plan.levels);
  const wing = selection?.kind === "wing" ? wings.find((w) => w.wing.wallId === selection.id) : undefined;
  const ofExtension = extensionWallIds(ground);
  const garden = selection?.kind === "ground" ? ground.grounds?.[selection.id] : undefined;
  const house = !wall && !extension && !wing && !garden;
  const houseFinish = useProjectState((s) => s.appearance?.exterior);
  const finishOf = (w: OutsideWall) => {
    const f = activeLevelOf(plan, w.levelId).walls[w.wallId]?.finish;
    return f ? EXTERIOR_FINISH_LABEL[f] : houseFinish ? EXTERIOR_FINISH_LABEL[houseFinish] : "";
  };
  const title = readOnly ? "Whole house" : pickedOpening ? (pickedOpening.kind === "door" ? "Door" : "Window") : extension ? extensionName(ground, extension.extension.id) : wing ? wingName(plan, wing.wing.wallId) : wall ? wall.name : "Whole house";
  const settings = readOnly ? (
    <HouseSettings />
  ) : (
    <>
      <section className="outside-tree">
        <h2 className="panel-label">Outside of your house</h2>
        <ul>
          <li>
            <button type="button" className={`tree-row${house ? " is-current" : ""}`} aria-current={house || undefined} onClick={pickHouse} data-testid="outside-house">
              <span>Whole house</span>
              <span className="tree-meta">Roof, frames, door</span>
            </button>
          </li>
          {floors.map((floor) => (
            <li key={floor.level.id}>
              {floor.label && <h3 className="tree-floor">{floor.label}</h3>}
              <ul>
                {floor.walls.filter((w) => !ofExtension.has(w.wallId)).map((w) => (
                  <li key={w.wallId}>
                    <button
                      type="button"
                      className={`tree-row${pickedWall === w.wallId && !pickedElement ? " is-current" : ""}`}
                      aria-current={(pickedWall === w.wallId && !pickedElement) || undefined}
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
                              className={`tree-row is-child${pickedElement === e.id ? " is-current" : ""}`}
                              aria-current={pickedElement === e.id || undefined}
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
                        <button type="button" className={`tree-row${wing?.wing.wallId === w.wallId ? " is-current" : ""}`} aria-current={wing?.wing.wallId === w.wallId || undefined} onClick={() => pickWing(plan, w.wallId)} data-testid="outside-wing">
                          <span>{wingName(plan, w.wallId)}</span>
                          <span className="tree-meta">{own ? `${SECTION_ROOF_LABEL[own.form]} roof` : "Main roof"}</span>
                        </button>
                      </li>
                    );
                  })}
                {floor.level.id === ground.id &&
                  extensions.map((x) => (
                    <li key={x.extension.id}>
                      <button type="button" className={`tree-row${extension === x ? " is-current" : ""}`} aria-current={extension === x || undefined} onClick={() => pickExtension(x.extension.id)} data-testid="outside-extension">
                        <span>{extensionName(ground, x.extension.id)}</span>
                        <span className="tree-meta">{SECTION_ROOF_LABEL[x.extension.roof.form]} roof</span>
                      </button>
                      <ul>
                        {[x.frontWallId, x.sideAId, x.sideBId].map((id, i) => (
                          <li key={id}>
                            <button type="button" className={`tree-row is-child${pickedWall === id ? " is-current" : ""}`} aria-current={pickedWall === id || undefined} onClick={() => pickWall(plan, id)} data-testid="outside-extension-wall">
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
          <GardenRows level={ground} picked={garden?.id ?? null} />
        </ul>
      </section>
      {pickedOpening && openingLevel ? (
        <div className="exterior-opening" data-testid="opening-settings">
          <OpeningInspector level={openingLevel} opening={pickedOpening} />
        </div>
      ) : extension ? (
        <ExtensionSettings key={extension.extension.id} level={ground} x={extension} />
      ) : wing ? (
        <WingSettings key={wing.wing.wallId} plan={plan} level={wing.level} wing={wing.wing} />
      ) : garden ? (
        <GroundSettings key={garden.id} plan={plan} level={ground} ground={garden} />
      ) : wall ? (
        <WallSettings wall={wall} plan={plan} picked={pickedElement} />
      ) : (
        <HouseSettings />
      )}
    </>
  );
  return (
    <aside className={`side-panel exterior-panel${phone ? " is-sheet" : ""}`} aria-label="Outside of your house" data-testid="exterior-panel">
      {phone && (
        <button type="button" className="sheet-toggle" aria-expanded={open} onClick={() => setOpen(!open)} data-testid="exterior-sheet-toggle">
          <strong>{title}</strong>
          <span className="tree-meta">{open ? "Close" : "Change the look"}</span>
          <ChevronDownIcon width={18} height={18} />
        </button>
      )}
      {(!phone || open) && settings}
    </aside>
  );
}

/** The patios, driveways and garages in the garden, and the terrace and drives it's drawn with until the plan has its own. */
function GardenRows({ level, picked }: { level: Level; picked: Id | null }) {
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
              <button type="button" className={`tree-row${picked === g.id ? " is-current" : ""}`} aria-current={picked === g.id || undefined} onClick={() => {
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

function HouseSettings() {
  const readOnly = useSessionState((s) => s.readOnly);
  return (
    <section className="panel-section">
      <h2 className="panel-title">Whole house</h2>
      <p className="field-hint">The look of every wall that has no facing of its own, the roof, the window frames and the front door.{readOnly ? "" : " Pick a wall in the list to give it its own facing."}</p>
      <ExteriorLook />
    </section>
  );
}

const FACES: Record<string, string> = { north: "north", south: "south", east: "east", west: "west" };

function WallSettings({ wall, plan, picked }: { wall: OutsideWall & { floorLabel: string | null }; plan: PlanDocument; picked: Id | null }) {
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
      <WallExterior level={level} wallId={wall.wallId} ground={index === 0} top={index === plan.levels.length - 1} picked={picked} onPick={(id) => pickElement(plan, id)} />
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

/** Adds a porch, chimney, dormer or balcony to the picked wall if it can take one, else to the best wall for it. */
export function addToOutside(kind: ElementKind): string | null {
  const plan = editor.current();
  const s = editorStores.session.getState();
  if (kind === "dormer" && dormerProblem()) return dormerProblem();
  const floors = outsideOf(plan);
  const top = floors.length - 1;
  const pickedId = s.selection?.kind === "wall" ? s.selection.id : s.selection?.kind === "element" ? plan.levels.flatMap((l) => Object.values(l.elements ?? {})).find((e) => e.id === s.selection!.id)?.wallId : undefined;
  if (kind === "balcony") return addBalconyOutside(pickedId ?? null);
  const picked = pickedId ? outsideWall(plan, pickedId) : null;
  const floorIndex = kind === "dormer" ? top : 0;
  const floor = floors[floorIndex];
  if (!floor) return "There's no outside wall to put it on.";
  const order = (["front", "left", "right", "back"] as const).map((f) => floor.walls.filter((w) => w.facing === f)).flat();
  // A chimney reads best on a side wall.
  if (kind === "chimney") order.sort((a, b) => Number(b.facing === "left" || b.facing === "right") - Number(a.facing === "left" || a.facing === "right"));
  const candidates = picked && picked.levelId === floor.level.id ? [picked, ...order.filter((w) => w.wallId !== picked.wallId)] : order;
  const width = ELEMENT_LIMITS[kind].width.default;
  for (const w of candidates) {
    const offset = elementSpot(floor.level, w.wallId, kind, width);
    if (offset === null) continue;
    // Added and picked, ready to drag where it's wanted.
    return commitPart({ kind: "add", element: kind, width, spot: { wallId: w.wallId, offset } });
  }
  if (kind === "dormer") return "There's no clear roof slope left for a dormer. Move or remove one, or change the roof.";
  return `There's no wall with room for a ${kind} on the ${floor.label?.toLowerCase() ?? "house"}.`;
}
