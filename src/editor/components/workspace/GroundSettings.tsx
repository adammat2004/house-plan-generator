"use client";

import { DRIVEWAY_SURFACES, EXTERIOR_FINISH_LABEL, EXTERIOR_FINISHES, GARAGE_DOUBLE, GARAGE_ROOFS, GROUND_LIMITS, GROUND_STYLE_LABEL, GROUND_STYLES, GROUND_SURFACE_LABEL, isStyledGround, PATIO_SURFACES, POOL_SURROUNDS, SECTION_ROOF_LABEL, type GroundStyle } from "@/domain/exterior/catalog";
import { groundStyle, groundSurface, resizeGround, restyleGround, styleSize } from "@/domain/exterior/grounds";
import { applyCommand, describeEntity, type GroundChanges } from "@/domain/commands";
import type { EnvelopeSide } from "@/domain/geometry/envelope";
import type { Ground, GroundSurface, Level, PlanDocument, WallFinish } from "@/domain/plan/types";
import { Button, SegmentedControl, SelectField } from "@/components/ui/controls";
import { CopyIcon, RotateIcon, TrashIcon } from "@/components/ui/icons";
import { editor } from "../../state/editor";
import { facingOf, rearSide, type Facing } from "../../state/outside";
import { run } from "../inspector/frame";
import { copyGround } from "./outsideParts";
import { SizeControl } from "./SectionSettings";

/** The settings of something picked in the garden: which sort it is, its size, what it's laid in or built of, and which way it faces. */

const HOUSE = "house";
const HINT: Record<Ground["kind"], string> = {
  patio: "Drag it about the garden, pull its handles, or set it here.",
  driveway: "Drag it along the street, pull its handles, or set it here.",
  garage: "Drag it about the plot, pull its handles, or set it here.",
  pool: "Drag it about the garden, or pull its handles to make it bigger.",
  hot_tub: "It can stand under a pergola or on a patio.",
  garden_room: "A gym, an office, a bar: drag it where you want it.",
  pergola: "Put it over a patio, a hot tub or an outdoor kitchen.",
  carport: "Drag it over a driveway, or beside the house.",
  outdoor_kitchen: "Best on a patio, with a pergola over it.",
  fire_pit: "Drag it about the garden to where people will sit.",
  fountain: "Try it in the middle of a drive, or at the end of a path.",
  court: "Drag it about the garden. It needs a good deal of room.",
  tree: "Wider trees grow taller.",
  flower_bed: "Drag it along a wall or a path, or pull it longer.",
  garden_wall: "It settles against the edge of the plot and other walls.",
  gates: "Put them where the driveway meets the street.",
};
const ROOFED = ["garage", "garden_room", "carport"] as const;
const hasRoof = (g: Ground): g is Extract<Ground, { kind: (typeof ROOFED)[number] }> => (ROOFED as readonly string[]).includes(g.kind);
/** Which way each looks matters for these; the rest are the same from either side, or turned by their size. */
const TURN: Record<EnvelopeSide, EnvelopeSide> = { south: "east", east: "north", north: "west", west: "south" };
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
  /** Another sort of the same thing, at the size that sort is usually made if that's not this one's. */
  const restyle = (style: GroundStyle) => {
    const size = styleSize(g.kind, groundStyle(g), style);
    // A summer house is known by its little pitched roof.
    const whole: GroundChanges = { style, ...(style === "summer_house" ? { roof: "gabled" } : {}) };
    const fits = size && restyleGround(level, g, size).find((way) => applyCommand(editor.current(), update({ ...whole, ...way })).ok);
    change({ ...whole, ...fits });
  };
  const attempt = (w: number, d: number) => void editor.preview(update(sized(w, d)));
  const sides = (["south", "east", "north", "west"] as EnvelopeSide[]).map((side) => ({ side, facing: facingOf(side, rearSide(plan)) }));
  return (
    <section className="panel-section" data-testid="ground-settings">
      <div>
        <h2 className="panel-title">{describeEntity(level, g.id)}</h2>
        <p className="field-hint">{HINT[g.kind]}</p>
      </div>
      {isStyledGround(g.kind) && (
        <SelectField
        label="Type"
        value={groundStyle(g)!}
        testId="ground-style"
        options={(GROUND_STYLES[g.kind] as readonly GroundStyle[]).map((s) => ({ value: s, label: (GROUND_STYLE_LABEL[g.kind as keyof typeof GROUND_STYLE_LABEL] as Record<string, string>)[s] }))}
        onChange={(s) => restyle(s as GroundStyle)}
        />
      )}
      <div className="panel-group">
        <h3 className="detail-heading">Size</h3>
        <SizeControl label="Width" value={g.width} min={width.min} max={width.max} onTry={(v) => attempt(v, g.depth)} onSet={(v) => change(sized(v, g.depth))} testId="ground-width" />
        <SizeControl label={g.kind === "driveway" ? "Length" : "Depth"} value={g.depth} min={depth.min} max={depth.max} onTry={(v) => attempt(g.width, v)} onSet={(v) => change(sized(g.width, v))} testId="ground-depth" />
      </div>
      {g.kind === "garage" && (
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
      )}
      {hasRoof(g) && (
        <SegmentedControl label={g.kind === "garage" ? "Door faces" : "Faces"} value={g.facing} options={sides.map((s) => ({ value: s.side, label: DOOR_FACES[s.facing] }))} onChange={(facing) => change({ facing: facing as EnvelopeSide })} testIdPrefix="garage-faces" />
      )}
      {hasRoof(g) && groundStyle(g) !== "greenhouse" && (
        <SegmentedControl label="Roof" value={g.roof} options={GARAGE_ROOFS.map((r) => ({ value: r, label: SECTION_ROOF_LABEL[r] }))} onChange={(roof) => change({ roof: roof as (typeof GARAGE_ROOFS)[number] })} testIdPrefix="garage-roof" />
      )}
      {(g.kind === "garage" || (g.kind === "garden_room" && groundStyle(g) !== "greenhouse")) && (
        <SelectField
          label="Walls"
          value={g.finish ?? HOUSE}
          testId="garage-finish"
          options={[{ value: HOUSE, label: "Same as the house" }, ...EXTERIOR_FINISHES.map((f) => ({ value: f, label: EXTERIOR_FINISH_LABEL[f] }))]}
          onChange={(f) => change({ finish: f === HOUSE ? null : (f as WallFinish) })}
        />
      )}
      {g.kind === "pool" && (
        <SelectField
        label="Around it"
        value={g.surround ?? "paving"}
        testId="pool-surround"
        options={POOL_SURROUNDS.map((s) => ({ value: s, label: s === "none" ? "Grass" : GROUND_SURFACE_LABEL[s] }))}
        onChange={(surround) => change({ surround: surround as (typeof POOL_SURROUNDS)[number] })}
        />
      )}
      {(g.kind === "patio" || g.kind === "driveway") && (
        <SelectField
        label="Laid in"
        value={groundSurface(g)!}
        testId="ground-surface"
        options={(g.kind === "patio" ? PATIO_SURFACES : DRIVEWAY_SURFACES).map((s) => ({ value: s, label: GROUND_SURFACE_LABEL[s] }))}
        onChange={(surface) => change({ surface: surface as GroundSurface })}
        />
      )}
      <div className="button-row">
        {!hasRoof(g) && g.kind !== "tree" && (
          <Button onClick={() => change({ facing: TURN[g.facing] })} data-testid="ground-turn">
            <RotateIcon width={16} height={16} /> Turn
          </Button>
        )}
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
