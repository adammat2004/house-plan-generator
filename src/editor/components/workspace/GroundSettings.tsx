"use client";

import { DRIVEWAY_SURFACES, EXTERIOR_FINISH_LABEL, EXTERIOR_FINISHES, GARAGE_DOUBLE, GARAGE_ROOFS, GROUND_LIMITS, GROUND_SURFACE_LABEL, PATIO_SURFACES, SECTION_ROOF_LABEL } from "@/domain/exterior/catalog";
import { groundSurface, resizeGround } from "@/domain/exterior/grounds";
import { applyCommand, describeEntity, type GroundChanges } from "@/domain/commands";
import type { EnvelopeSide } from "@/domain/geometry/envelope";
import type { Ground, GroundSurface, Level, PlanDocument, WallFinish } from "@/domain/plan/types";
import { Button, SegmentedControl, SelectField } from "@/components/ui/controls";
import { CopyIcon, TrashIcon } from "@/components/ui/icons";
import { editor } from "../../state/editor";
import { facingOf, rearSide, type Facing } from "../../state/outside";
import { run } from "../inspector/frame";
import { copyGround } from "./outsideParts";
import { SizeControl } from "./SectionSettings";

/** The settings of a patio, driveway or detached garage picked in Exterior: its size, what it's laid in or built of, and which way a garage opens. */

const HOUSE = "house";
const HINT: Record<Ground["kind"], string> = {
  patio: "Drag it about the garden, pull its handles, or set it here.",
  driveway: "Drag it along the street, pull its handles, or set it here.",
  garage: "Drag it about the plot, pull its handles, or set it here.",
};
const DOOR_FACES: Record<Facing, string> = { front: "Street", back: "Garden", left: "Left", right: "Right" };

export function GroundSettings({ plan, level, ground: g }: { plan: PlanDocument; level: Level; ground: Ground }) {
  const update = (changes: GroundChanges) => ({ type: "updateGround", groundId: g.id, changes }) as const;
  const change = (changes: GroundChanges) => run(update(changes));
  const { width, depth } = GROUND_LIMITS[g.kind];
  /** The likeliest way to make it that size that fits, measured from the plan as last kept. */
  const sized = (w: number, d: number) => {
    const document = editor.current();
    const kept = document.levels[0].grounds?.[g.id] ?? g;
    const ways = resizeGround(kept, w, d);
    return ways.find((way) => applyCommand(document, update(way)).ok) ?? ways[0];
  };
  const attempt = (w: number, d: number) => void editor.preview(update(sized(w, d)));
  const sides = (["south", "east", "north", "west"] as EnvelopeSide[]).map((side) => ({ side, facing: facingOf(side, rearSide(plan)) }));
  return (
    <section className="panel-section" data-testid="ground-settings">
      <div>
        <h2 className="panel-title">{describeEntity(level, g.id)}</h2>
        <p className="field-hint">{HINT[g.kind]}</p>
      </div>
      <div className="panel-group">
        <h3 className="detail-heading">Size</h3>
        <SizeControl label="Width" value={g.width} min={width.min} max={width.max} onTry={(v) => attempt(v, g.depth)} onSet={(v) => change(sized(v, g.depth))} testId="ground-width" />
        <SizeControl label={g.kind === "driveway" ? "Length" : "Depth"} value={g.depth} min={depth.min} max={depth.max} onTry={(v) => attempt(g.width, v)} onSet={(v) => change(sized(g.width, v))} testId="ground-depth" />
      </div>
      {g.kind === "garage" ? (
        <>
          <SegmentedControl
            label="Cars"
            value={g.width >= GARAGE_DOUBLE ? "two" : "one"}
            options={[
              { value: "one", label: "One car" },
              { value: "two", label: "Two cars" },
            ]}
            onChange={(v) => change(sized(v === "two" ? GARAGE_DOUBLE : width.default, g.depth))}
            testIdPrefix="garage-cars"
          />
          <SegmentedControl label="Door faces" value={g.facing} options={sides.map((s) => ({ value: s.side, label: DOOR_FACES[s.facing] }))} onChange={(facing) => change({ facing: facing as EnvelopeSide })} testIdPrefix="garage-faces" />
          <SegmentedControl label="Roof" value={g.roof} options={GARAGE_ROOFS.map((r) => ({ value: r, label: SECTION_ROOF_LABEL[r] }))} onChange={(roof) => change({ roof: roof as (typeof GARAGE_ROOFS)[number] })} testIdPrefix="garage-roof" />
          <SelectField
            label="Walls"
            value={g.finish ?? HOUSE}
            testId="garage-finish"
            options={[{ value: HOUSE, label: "Same as the house" }, ...EXTERIOR_FINISHES.map((f) => ({ value: f, label: EXTERIOR_FINISH_LABEL[f] }))]}
            onChange={(f) => change({ finish: f === HOUSE ? null : (f as WallFinish) })}
          />
        </>
      ) : (
        <SelectField
          label="Laid in"
          value={groundSurface(g)!}
          testId="ground-surface"
          options={(g.kind === "patio" ? PATIO_SURFACES : DRIVEWAY_SURFACES).map((s) => ({ value: s, label: GROUND_SURFACE_LABEL[s] }))}
          onChange={(surface) => change({ surface: surface as GroundSurface })}
        />
      )}
      <div className="button-row">
        <Button
          onClick={() => {
            const why = copyGround(g.id);
            if (why) editor.notify("info", why);
          }}
          data-testid="ground-panel-copy"
        >
          <CopyIcon width={16} height={16} /> Copy
        </Button>
        <Button variant="danger-ghost" onClick={() => run({ type: "deleteGround", groundId: g.id })} data-testid="ground-panel-remove">
          <TrashIcon width={16} height={16} /> Remove
        </Button>
      </div>
    </section>
  );
}
