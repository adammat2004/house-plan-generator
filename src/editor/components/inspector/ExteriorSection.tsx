"use client";

import { shapeChanges } from "@/domain/exterior/windowShape";
import { analyzeEnvelope } from "@/domain/geometry/envelope";
import { deriveLevelGeometry } from "@/domain/geometry/derive";
import { roundToPrecision } from "@/domain/geometry/numeric";
import {
  BALUSTRADE_LABEL,
  BALUSTRADES,
  ELEMENT_LABEL,
  elementGroup,
  ELEMENT_LIMITS,
  EXTERIOR_FINISH_LABEL,
  EXTERIOR_FINISHES,
  inRoof,
  PORCH_STYLE_LABEL,
  PORCH_STYLE_SIZE,
  PORCH_STYLES,
  takesWallColour,
  WALL_COLOUR_LABEL,
  WALL_COLOURS,
  WINDOW_SHAPE_LABEL,
  WINDOW_SHAPES,
  WINDOW_STYLE_LABEL,
  WINDOW_STYLES,
} from "@/domain/exterior/catalog";
import type { ElementChanges } from "@/domain/commands";
import type { ElementKind, ExteriorElement, Id, Level, PorchStyle, WallFinish, Window } from "@/domain/plan/types";
import { Button, NumberField, Segmented, SelectField, Toggle } from "@/components/ui/controls";
import { TrashIcon } from "@/components/ui/icons";
import { editor, useProjectState } from "../../state/editor";
import { outsideOf } from "../../state/outside";
import { MM_FIELD, run, Section } from "./frame";
import { addBalconyOutside, changeElement, commitPart, showsOnRoof } from "../workspace/outsideParts";

const HOUSE = "house";
const NATURAL = "natural";
const ROOF_OPTIONS = [
  { value: "flat", label: "Flat" },
  { value: "gabled", label: "Gabled" },
] as const;

/** Where a new element of `width` fits on a wall: centred on its outside door if there is one, else in the middle, clear of what's there; a dormer only where the roof can hold it. */
export function elementSpot(level: Level, wallId: Id, kind: ElementKind, width: number): number | null {
  const axis = deriveLevelGeometry(level).axes.get(wallId);
  if (!axis || axis.length < width) return null;
  const taken = Object.values(level.elements ?? {})
    .filter((e) => e.wallId === wallId && elementGroup(e.kind) === elementGroup(kind))
    .map((e) => [e.offset, e.offset + e.width] as const);
  if (kind === "chimney") for (const o of Object.values(level.openings)) if (o.wallId === wallId) taken.push([o.offset, o.offset + o.width]);
  const door = kind === "porch" ? Object.values(level.openings).find((o) => o.wallId === wallId && o.kind === "door" && !o.garage) : undefined;
  const centre = door ? door.offset + door.width / 2 : axis.length / 2;
  const fits = (offset: number) => offset >= 0 && offset + width <= axis.length && taken.every(([a, b]) => offset + width <= a + 1e-6 || offset >= b - 1e-6) && (!inRoof(kind) || showsOnRoof(kind, { wallId, offset, width }));
  // Try the preferred spot, then step out either way.
  for (let step = 0; step <= axis.length; step += 0.1) {
    for (const offset of [centre - width / 2 + step, centre - width / 2 - step]) {
      const o = roundToPrecision(Math.min(Math.max(offset, 0), axis.length - width));
      if (fits(o)) return o;
    }
  }
  return null;
}

/** Moves a dormer to the first wall, front first, whose roof can hold it. Null when done, else why not. */
export function moveDormerIntoView(element: Pick<ExteriorElement, "id" | "width" | "kind">): string | null {
  const plan = editor.current();
  const floor = outsideOf(plan).find((f) => f.level.elements?.[element.id]);
  for (const w of floor?.walls ?? []) {
    const offset = elementSpot(floor!.level, w.wallId, element.kind, element.width);
    if (offset !== null) return commitPart({ kind: "move", elementId: element.id, spot: { wallId: w.wallId, offset } });
  }
  return "No side of this roof can hold it. Pick a hipped roof, or make it narrower.";
}

/** An outside wall's own facing, and the porches, chimneys, dormers and balconies on it. */
export function WallExterior({ level, wallId, ground, top, onPick }: { level: Level; wallId: Id; ground: boolean; top: boolean; onPick?: (elementId: Id) => void }) {
  const wall = level.walls[wallId];
  const appearance = useProjectState((p) => p.appearance);
  const pitched = appearance?.roofForm === "hipped" || appearance?.roofForm === "gabled";
  const env = analyzeEnvelope(level);
  const side = env.ok ? env.info.sideOfWall[wallId] : undefined;
  const sameSide = env.ok && side ? env.info.wallsFacing[side] : [wallId];
  const finish = wall.finish;
  const setFinish = (value: string) => run({ type: "setWallFinish", wallIds: [wallId], finish: value === HOUSE ? null : (value as WallFinish) });
  const elements = Object.values(level.elements ?? {}).filter((e) => e.wallId === wallId);
  const add = (kind: ElementKind) => {
    if (kind === "balcony") {
      const refused = addBalconyOutside(wallId);
      if (refused) editor.notify("info", refused);
      return;
    }
    const { width } = ELEMENT_LIMITS[kind];
    const offset = elementSpot(level, wallId, kind, width.default);
    const why =
      offset !== null
        ? commitPart({ kind: "add", element: kind, width: width.default, spot: { wallId, offset } })
        : inRoof(kind)
          ? "There's no clear roof slope above this wall for that. Try another side."
          : `There's no room for a ${ELEMENT_LABEL[kind].toLowerCase()} on this wall.`;
    if (why) editor.notify("info", why);
  };
  const kinds: ElementKind[] = [...(ground ? (["porch", "chimney"] as const) : (["balcony"] as const)), ...(top && pitched ? (["dormer"] as const) : []), ...(top ? (["rooflight", "solar"] as const) : [])];
  return (
    <>
      <Section title="Outside finish">
        <SelectField
          label="Facing"
          value={finish ?? HOUSE}
          testId="wall-finish"
          options={[{ value: HOUSE, label: "Same as the house" }, ...EXTERIOR_FINISHES.map((f) => ({ value: f, label: EXTERIOR_FINISH_LABEL[f] }))]}
          onChange={setFinish}
        />
        {finish && takesWallColour(finish) && (
          <SelectField
            label="Colour"
            value={wall.finishColour ?? NATURAL}
            testId="wall-finish-colour"
            options={[{ value: NATURAL, label: "Natural" }, ...WALL_COLOURS.map((c) => ({ value: c, label: WALL_COLOUR_LABEL[c] }))]}
            onChange={(c) => run({ type: "setWallFinish", wallIds: [wallId], finish, colour: c === NATURAL ? null : (c as (typeof WALL_COLOURS)[number]) })}
          />
        )}
        {sameSide.length > 1 && (
          <Button data-testid="wall-finish-side" onClick={() => run({ type: "setWallFinish", wallIds: sameSide, finish: finish ?? null, colour: wall.finishColour ?? null })}>
            Use on every wall facing {side}
          </Button>
        )}
      </Section>
      {(kinds.length > 0 || elements.length > 0) && (
        <Section title="On this wall">
          {elements.map((e) =>
            onPick ? (
              <button key={e.id} type="button" className="tree-row" onClick={() => onPick(e.id)} data-testid={`element-${e.kind}`}>
                <span>{ELEMENT_LABEL[e.kind]}</span>
                <span className="tree-meta">{e.width.toFixed(1)} m wide</span>
              </button>
            ) : (
              <ElementSettings key={e.id} element={e} titled />
            ),
          )}
          {kinds.length > 0 && (
            <div className="button-row">
              {kinds.map((k) => (
                <Button key={k} onClick={() => add(k)} data-testid={`add-${k}`}>
                  Add {ELEMENT_LABEL[k].toLowerCase()}
                </Button>
              ))}
            </div>
          )}
          {top && !pitched && <p className="field-hint">Dormers need a pitched roof.</p>}
        </Section>
      )}
    </>
  );
}

/** The settings of one porch, chimney, dormer or balcony; `titled` where it's one of several. */
export function ElementSettings({ element, titled = false }: { element: ExteriorElement; titled?: boolean }) {
  const hidden = inRoof(element.kind) && !showsOnRoof(element.kind, element);
  const update = (changes: ElementChanges) => changeElement(element.id, changes) ?? true;
  /** Another kind of porch, at the size that kind suits if there's room for it. */
  const restyle = (style: PorchStyle) => {
    const wall = deriveLevelGeometry(editor.current().levels[0]).axes.get(element.wallId);
    const usual = PORCH_STYLE_SIZE[style];
    const width = Math.min(usual?.width ?? element.width, wall?.length ?? Infinity);
    const offset = wall ? roundToPrecision(Math.min(Math.max(element.offset + (element.width - width) / 2, 0), wall.length - width)) : element.offset;
    if (usual && changeElement(element.id, { style, width: roundToPrecision(width), depth: usual.depth, offset }) === null) return;
    const why = changeElement(element.id, { style });
    if (why) editor.notify("info", why);
  };
  const remove = (
    <Button variant="danger-ghost" onClick={() => run({ type: "deleteElement", elementId: element.id })} data-testid="delete-element">
      <TrashIcon width={16} height={16} /> Remove
    </Button>
  );
  return (
    <div className="element-row" data-testid={`element-${element.kind}`}>
      {titled && (
        <div className="rear-row">
          <strong>{ELEMENT_LABEL[element.kind]}</strong>
          {remove}
        </div>
      )}
      {hidden && <p className="field-hint">It doesn&apos;t show here: there&apos;s no roof slope above this wall to hold it. Move it, or change the roof.</p>}
      {hidden && (
        <Button
          onClick={() => {
            const why = moveDormerIntoView(element);
            if (why) editor.notify("info", why);
          }}
          data-testid="dormer-into-view"
        >
          Move it where it shows
        </Button>
      )}
      <div className="field-row">
        <NumberField label="Width" value={element.width} {...MM_FIELD} onCommit={(width) => update({ width })} />
        {"depth" in element && <NumberField label={inRoof(element.kind) ? "Up the roof" : "Depth"} value={element.depth} {...MM_FIELD} onCommit={(depth) => update({ depth })} />}
      </div>
      <NumberField label="From the corner" value={element.offset} {...MM_FIELD} onCommit={(offset) => update({ offset })} />
      {element.kind === "porch" && (
        <SelectField
          label="Type"
          value={element.style ?? "posts"}
          testId="porch-style"
          options={PORCH_STYLES.map((p) => ({ value: p, label: PORCH_STYLE_LABEL[p] }))}
          onChange={(p) => restyle(p as PorchStyle)}
        />
      )}
      {"roof" in element && !(element.kind === "porch" && element.style === "canopy") && <Segmented label="Roof" value={element.roof} options={ROOF_OPTIONS} onChange={(roof) => update({ roof })} />}
      {element.kind === "balcony" && <Segmented label="Railing" value={element.balustrade ?? "metal"} options={BALUSTRADES.map((b) => ({ value: b, label: BALUSTRADE_LABEL[b] }))} onChange={(balustrade) => update({ balustrade })} />}
      {element.kind === "chimney" && (
        <SelectField
          label="Facing"
          value={element.finish ?? "brick"}
          options={EXTERIOR_FINISHES.map((f) => ({ value: f, label: EXTERIOR_FINISH_LABEL[f] }))}
          onChange={(finish) => update({ finish: finish === "brick" ? null : finish })}
        />
      )}
      {!titled && <div className="button-row">{remove}</div>}
    </div>
  );
}

/** How an outside window is divided, and its shutters. */
export function WindowExterior({ opening, external }: { opening: Window; external: boolean }) {
  const update = (changes: Record<string, unknown>) => run({ type: "updateOpening", openingId: opening.id, changes });
  return (
    <Section title="Style">
      <SelectField
        label="Glazing"
        value={opening.style ?? "casement"}
        testId="window-style"
        options={WINDOW_STYLES.map((s) => ({ value: s, label: WINDOW_STYLE_LABEL[s] }))}
        onChange={(style) => update({ style: style === "casement" ? null : style })}
      />
      {external && !opening.bay && (
        <Segmented
          label="Shape"
          value={opening.shape ?? "square"}
          options={(["square", ...WINDOW_SHAPES] as const).map((s) => ({ value: s, label: WINDOW_SHAPE_LABEL[s] }))}
          onChange={(shape) => update(shapeChanges(opening, shape === "square" ? null : shape))}
        />
      )}
      {external && !opening.shape && <Toggle label="Bay window" checked={!!opening.bay} testId="window-bay" onChange={() => update(opening.bay ? { bay: null } : { bay: true, shutters: null })} />}
      {external && !opening.bay && !opening.shape && <Toggle label="Shutters" checked={!!opening.shutters} testId="window-shutters" onChange={() => update({ shutters: opening.shutters ? null : true })} />}
    </Section>
  );
}
