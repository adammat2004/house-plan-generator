"use client";

import { EXTENSION_LIMITS, EXTERIOR_FINISH_LABEL, EXTERIOR_FINISHES, SECTION_PITCH, SECTION_ROOF_FINISHES, SECTION_ROOF_FORMS, SECTION_ROOF_LABEL, sectionRoofFinish, takesWallColour, WALL_COLOUR_LABEL, WALL_COLOURS } from "@/domain/exterior/catalog";
import { extensionReach, extensionStoreys,  type ExtensionParts, type Wing } from "@/domain/exterior/extensions";
import { countedParts } from "@/domain/exterior/hidden";
import { inWords } from "@/domain/words";
import type { ExtensionChanges } from "@/domain/commands";
import type { Level, PlanDocument, SectionRoof, SectionRoofForm, WallColour, WallFinish } from "@/domain/plan/types";
import { DEFAULT_APPEARANCE } from "@/domain/project/schema";
import { Button, NumberField, SegmentedControl, SelectField } from "@/components/ui/controls";
import { CopyIcon, TrashIcon } from "@/components/ui/icons";
import { lengthText } from "@/components/units";
import { ROOF } from "../../rendering/three/exteriorPalette";
import { editor, useProjectState } from "../../state/editor";
import { extensionName, wingName } from "../../state/outside";
import { run } from "../inspector/frame";
import { ROOF_LABEL, Swatches } from "../present/ExteriorLook";
import { copyExtension } from "./outsideParts";

/** The settings of a section of the house picked in Exterior: an extension's size, place, roof and facing, or a wing's own roof. */

const HOUSE = "house";
const NATURAL = "natural";

const ROOF_ART: Record<SectionRoofForm, string> = {
  flat: "M6 13h36v4H6zM9 17h30v12H9z",
  lean_to: "M6 18 42 8v5L6 22zM9 21v8h30V14",
  gabled: "M5 19 24 6l19 13M9 17v12h30V17",
  hipped: "M5 18 15 7h18l10 11zM9 18v11h30V18",
};

/** A length by slider, seen in 3D as it moves and kept as one edit when it's let go, or typed exactly. */
export function SizeControl({ label, value, min, max, onTry, onSet, testId }: { label: string; value: number; min: number; max: number; onTry: (v: number) => void; onSet: (v: number) => boolean | string; testId: string }) {
  const settle = () => editor.commitPreview();
  return (
    <div className="size-control">
      <input
        type="range"
        min={min}
        max={Math.max(max, value)}
        step={0.05}
        value={value}
        aria-label={`${label} slider`}
        aria-valuetext={lengthText(value, 2)}
        onChange={(e) => onTry(Number(e.currentTarget.value))}
        onPointerUp={settle}
        onKeyUp={settle}
        onBlur={settle}
        data-testid={`${testId}-slider`}
      />
      <NumberField label={label} value={value} decimals={2} onCommit={onSet} testId={testId} />
    </div>
  );
}

/** The four shapes a section's roof can take, its pitch, and what covers it. */
function RoofChoices({ roof, onChange, onTry }: { roof: SectionRoof; onChange: (roof: SectionRoof) => void; onTry: (roof: SectionRoof) => void }) {
  const house = useProjectState((s) => s.appearance)?.roof ?? DEFAULT_APPEARANCE.roof;
  const range = roof.form === "flat" ? null : SECTION_PITCH[roof.form];
  const pitch = roof.pitch ?? range?.default;
  return (
    <>
      <div className="roof-cards" role="radiogroup" aria-label="Roof shape">
        {SECTION_ROOF_FORMS.map((form) => (
          <button
            key={form}
            type="button"
            role="radio"
            aria-checked={roof.form === form}
            className={roof.form === form ? "is-active" : undefined}
            // A covering that suits the new shape too comes along; the pitch starts again at what's usual for it.
            onClick={() => roof.form !== form && onChange({ form, ...(roof.finish && SECTION_ROOF_FINISHES[form].includes(roof.finish) ? { finish: roof.finish } : {}) })}
            data-testid={`section-roof-${form}`}
          >
            <svg viewBox="0 0 48 32" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden>
              <path d={ROOF_ART[form]} />
            </svg>
            {SECTION_ROOF_LABEL[form]}
          </button>
        ))}
      </div>
      {range && pitch !== undefined && (
        <div className="position-row">
          <input
            type="range"
            min={range.min}
            max={range.max}
            step={1}
            value={pitch}
            aria-label="Pitch of this roof"
            onChange={(e) => onTry({ ...roof, pitch: Number(e.currentTarget.value) })}
            onPointerUp={() => editor.commitPreview()}
            onKeyUp={() => editor.commitPreview()}
            onBlur={() => editor.commitPreview()}
            data-testid="section-roof-pitch"
          />
          <output className="position-value">{pitch}°</output>
        </div>
      )}
      <Swatches label="Roof covering" options={SECTION_ROOF_FINISHES[roof.form]} value={sectionRoofFinish(roof.form, roof.finish, house)} names={ROOF_LABEL} swatch={ROOF} onPick={(finish) => onChange({ ...roof, finish })} testPrefix="section-covering" />
    </>
  );
}

export function ExtensionSettings({ plan, x }: { plan: PlanDocument; x: ExtensionParts }) {
  const level = plan.levels[0];
  const id = x.extension.id;
  const reach = extensionReach(level, x);
  const change = (changes: ExtensionChanges) => run({ type: "updateExtension", extensionId: id, changes });
  const attempt = (changes: ExtensionChanges) => void editor.preview({ type: "updateExtension", extensionId: id, changes });
  const { width, depth, height } = EXTENSION_LIMITS;
  // Widening past the end of its wall slides it back along, so the slider goes as wide as the wall allows.
  const widest = Math.min(width.max, reach.max - reach.min);
  const places = { left: reach.min, centre: (reach.min + reach.max - x.width) / 2, right: reach.max - x.width };
  const place = (Object.keys(places) as Array<keyof typeof places>).find((k) => Math.abs(places[k] - x.offset) < 0.03);
  const front = level.walls[x.frontWallId];
  const storeys = extensionStoreys(plan, id);
  // Its facing goes all the way up; a command reaches one floor.
  const face = (finish: WallFinish | null, colour?: WallColour | null) =>
    void editor.dispatchAll(storeys.map((s) => ({ type: "setWallFinish", wallIds: [s.sideAId, s.frontWallId, s.sideBId], finish, ...(colour !== undefined ? { colour } : {}) })));
  const behind = countedParts(storeys.flatMap(({ extension: e }) => [...(e.covered?.elements ?? []), ...(e.covered?.openings ?? [])]));
  const tallest = plan.levels.length;
  return (
    <section className="panel-section" data-testid="extension-settings">
      <div>
        <h2 className="panel-title">{extensionName(level, id)}</h2>
        <p className="field-hint">Pull its handles in the picture, drag it along the house, or set it here. Click it again to pick one of its walls, doors or windows.</p>
        {behind.length > 0 && (
          <p className="field-hint" data-testid="extension-hides">
            Hidden behind it: {inWords(behind)}. They come back if you move or remove it.
          </p>
        )}
      </div>
      <div className="panel-group">
        <h3 className="detail-heading">Storeys</h3>
        <div className="storeys-stepper" role="group" aria-label="Storeys of this extension">
          <button type="button" aria-label="Take a storey off the extension" disabled={storeys.length < 2} onClick={() => editor.raiseExtension(id, storeys.length - 1)} data-testid="extension-storey-remove">
            −
          </button>
          <output aria-live="polite" data-testid="extension-storeys">
            {storeys.length}
          </output>
          <button type="button" aria-label="Add a storey to the extension" disabled={storeys.length >= tallest} onClick={() => editor.raiseExtension(id, storeys.length + 1)} data-testid="extension-storey-add">
            +
          </button>
        </div>
        <p className="field-hint">
          {storeys.length > 1
            ? `${storeys.map((s, k) => plan.levels[k].rooms[s.extension.roomId]?.name).join(", with ")} above.`
            : tallest > 1
              ? "Add one for a room upstairs, with a way in from the landing where there's space."
              : "It can be as tall as the house. Add a storey to the house first to build up here."}
        </p>
      </div>
      <div className="panel-group">
        <h3 className="detail-heading">Size</h3>
        <SizeControl label="Width" value={x.width} min={width.min} max={widest} onTry={(v) => attempt({ width: v })} onSet={(v) => change({ width: v })} testId="extension-width" />
        <SizeControl label="Depth" value={x.depth} min={depth.min} max={depth.max} onTry={(v) => attempt({ depth: v })} onSet={(v) => change({ depth: v })} testId="extension-depth" />
        <SizeControl label={storeys.length > 1 ? "Top storey wall height" : "Wall height"} value={x.height} min={height.min} max={height.max} onTry={(v) => attempt({ height: v })} onSet={(v) => change({ height: v })} testId="extension-height" />
      </div>
      <div className="panel-group">
        <h3 className="detail-heading">Place on the wall</h3>
        <SegmentedControl
          label="Place on the wall"
          value={place ?? ""}
          options={[
            { value: "left", label: "Left" },
            { value: "centre", label: "Centre" },
            { value: "right", label: "Right" },
          ]}
          onChange={(k) => k && change({ offset: places[k as keyof typeof places] })}
          testIdPrefix="extension-place"
        />
      </div>
      <div className="panel-group">
        <h3 className="detail-heading">Roof shape</h3>
        <RoofChoices roof={x.extension.roof} onChange={(roof) => change({ roof })} onTry={(roof) => attempt({ roof })} />
      </div>
      <div className="panel-group">
        <SelectField
          label="Walls"
          value={front.finish ?? HOUSE}
          testId="extension-finish"
          options={[{ value: HOUSE, label: "Same as the house" }, ...EXTERIOR_FINISHES.map((f) => ({ value: f, label: EXTERIOR_FINISH_LABEL[f] }))]}
          onChange={(f) => face(f === HOUSE ? null : (f as WallFinish))}
        />
        {front.finish && takesWallColour(front.finish) && (
          <SelectField
            label="Colour"
            value={front.finishColour ?? NATURAL}
            testId="extension-colour"
            options={[{ value: NATURAL, label: "Natural" }, ...WALL_COLOURS.map((c) => ({ value: c, label: WALL_COLOUR_LABEL[c] }))]}
            onChange={(c) => face(front.finish!, c === NATURAL ? null : (c as WallColour))}
          />
        )}
      </div>
      <div className="button-row">
        <Button
          onClick={() => {
            const why = copyExtension(id);
            if (why) editor.notify("info", why);
          }}
          data-testid="extension-panel-copy"
        >
          <CopyIcon width={16} height={16} /> Copy
        </Button>
        <Button variant="danger-ghost" onClick={() => run({ type: "deleteExtension", extensionId: id })} data-testid="extension-panel-remove">
          <TrashIcon width={16} height={16} /> Remove
        </Button>
      </div>
    </section>
  );
}

/** What a wing's roof starts as when it's given its own: a gable, which every shape of house can take. */
const OWN_ROOF: SectionRoof = { form: "gabled" };

export function WingSettings({ plan, level, wing }: { plan: PlanDocument; level: Level; wing: Wing }) {
  const roof = level.wingRoofs?.[wing.wallId] ?? null;
  const command = (next: SectionRoof | null) => ({ type: "setWingRoof", wallId: wing.wallId, roof: next }) as const;
  return (
    <section className="panel-section" data-testid="wing-settings">
      <div>
        <h2 className="panel-title">{wingName(plan, wing.wallId)}</h2>
        <p className="field-hint">This part of the house can sit under the main roof, or have a roof of its own.</p>
      </div>
      <SegmentedControl
        label="Roof over this wing"
        value={roof ? "own" : "house"}
        options={[
          { value: "house", label: "Same as the house" },
          { value: "own", label: "Its own" },
        ]}
        onChange={(v) => run(command(v === "own" ? (roof ?? OWN_ROOF) : null))}
        testIdPrefix="wing-roof"
      />
      {roof && (
        <div className="panel-group">
          <h3 className="detail-heading">Roof shape</h3>
          <RoofChoices roof={roof} onChange={(next) => run(command(next))} onTry={(next) => void editor.preview(command(next))} />
        </div>
      )}
    </section>
  );
}
