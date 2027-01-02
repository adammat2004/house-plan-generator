"use client";

import { describeEntity, type FurnitureChanges } from "@/domain/commands";
import { roomAtPoint } from "@/domain/design/analysis";
import { COLOURED_PART, FURNITURE_CATALOG, hasWorktop, mountOf } from "@/domain/furniture/catalog";
import { designById, designsFor, sizeIn } from "@/domain/furniture/designs";
import { wallFoot } from "@/domain/furniture/mounts";
import { designChanges } from "@/domain/furniture/swap";
import { DEFAULT_INTERIOR_STYLE } from "@/domain/design/renderRequest";
import { backDirection } from "@/domain/furniture/geometry";
import { FURNITURE_PROBLEM_TEXT, furnitureIssues } from "@/domain/furniture/issues";
import { isSanitary, isUnit, type FittingKey } from "@/domain/interior/fittings";
import { FURNITURE_COLOUR_SWATCH, WORKTOP_SWATCH } from "@/domain/interior/furnitureColours";
import { FURNITURE_COLOURS, WORKTOP_MATERIALS } from "@/domain/plan/schema";
import { levelKeepOut } from "@/domain/geometry/stairs";
import type { Furniture, Level } from "@/domain/plan/types";
import { Button, MenuItem, NumberField } from "@/components/ui/controls";
import { CopyIcon, RefreshIcon, TrashIcon } from "@/components/ui/icons";
import { editor, useDocumentState, useProjectState } from "../../state/editor";
import { DesignPicker, PieceArt } from "../furniture/DesignPicker";
import { InspectorFrame, MM_FIELD, mm, run, Section } from "./frame";
import { FittingsPicker } from "./FittingsPicker";
import { SwatchDots } from "./SwatchDots";

const PART_LABEL = { fabric: "Fabric", fronts: "Doors", wood: "Wood", body: "Colour" } as const;

/** The room's fitted parts that show on a piece. */
const UNIT_PARTS: readonly FittingKey[] = ["doors", "handles", "metal"];
const METAL_ONLY: readonly FittingKey[] = ["metal"];
const FITTED: Partial<Record<Furniture["kind"], readonly FittingKey[]>> = { kitchen_run: ["doors", "handles", "metal", "wallUnits", "splashback", "sink", "tap"] };

const FACING = ["south", "east", "north", "west"] as const;

/** Which way the front of a piece faces: the opposite of its back. */
function facing(item: Furniture): string {
  const back = backDirection(item.rotation);
  if (back.y > 0) return FACING[0];
  if (back.x < 0) return FACING[1];
  if (back.y < 0) return FACING[2];
  return FACING[3];
}

/**
 * Furniture is moved by dragging it, and settles against walls on its own;
 * this card gives its exact size, turns it, and says if it's in the way.
 */
export function FurnitureInspector({ level, item }: { level: Level; item: Furniture }) {
  const id = item.id;
  const spec = FURNITURE_CATALOG[item.kind];
  const update = (changes: FurnitureChanges) => run({ type: "updateFurniture", furnitureId: id, changes });
  const roomId = roomAtPoint(level, item.position);
  const plan = useDocumentState((s) => s.history.present);
  const problem = furnitureIssues(level, levelKeepOut(plan, level.id)).get(id);
  const part = COLOURED_PART[item.kind];
  const houseStyle = useProjectState((s) => s.appearance?.interiorStyle) ?? DEFAULT_INTERIOR_STYLE;
  const style = (roomId && level.rooms[roomId].interiorStyle) || houseStyle;
  const own = designById(item.design);
  const fitted = FITTED[item.kind] ?? (isUnit(item.kind) ? UNIT_PARTS : isSanitary(item.kind) ? METAL_ONLY : null);
  const usual = "The design's own";
  return (
    <InspectorFrame
      title={describeEntity(level, id)}
      summary={roomId ? `In ${level.rooms[roomId].name}` : "Outside the rooms"}
      menu={
        <>
          <MenuItem onSelect={() => editor.duplicateFurniture(id)} data-testid="duplicate-furniture">
            <span className="menu-item-main">
              <CopyIcon width={16} height={16} /> Duplicate
            </span>
            <small>⌘D</small>
          </MenuItem>
          <MenuItem onSelect={() => update(own ? sizeIn(item.kind, own) : { width: spec.width, depth: spec.depth, height: spec.height })}>Reset to standard size</MenuItem>
        </>
      }
    >
      <div className="product-row">
        <span className="product-thumb">
          <PieceArt kind={item.kind} style={style} design={item.design} size={80} />
        </span>
        <div className="product-info">
          <strong data-testid="furniture-size">
            {mm(item.width)} × {mm(item.depth)} mm
          </strong>
          <span className="field-hint">{own ? own.label : `Facing ${facing(item)}`}</span>
        </div>
      </div>
      {problem && (
        <p className="furniture-problem" role="status" data-testid="furniture-problem">
          {FURNITURE_PROBLEM_TEXT[problem]} Drag it clear, or use Furnish room to lay the room out again.
        </p>
      )}
      {designsFor(item.kind).length > 1 && (
        <Section title="Design">
          <DesignPicker kind={item.kind} style={style} value={own?.id} onChange={(d) => update(designChanges(item, designById(d ?? undefined)))} />
        </Section>
      )}
      {(part || hasWorktop(item.kind)) && (
        <Section title="Colour">
          {part && (
            <SwatchDots
              label={PART_LABEL[part]}
              testId="furniture-colour"
              value={item.colour ?? null}
              usual={usual}
              options={FURNITURE_COLOURS.map((c) => ({ value: c, ...FURNITURE_COLOUR_SWATCH[c] }))}
              onChange={(colour) => update({ colour })}
            />
          )}
          {hasWorktop(item.kind) && (
            <SwatchDots
              label="Worktop"
              testId="furniture-worktop"
              value={item.top ?? null}
              usual="The room's style"
              options={WORKTOP_MATERIALS.map((m) => ({ value: m, ...WORKTOP_SWATCH[m] }))}
              onChange={(top) => update({ top })}
            />
          )}
        </Section>
      )}
      {roomId && fitted && (
        <Section title={isUnit(item.kind) ? "Kitchen fittings" : "Fittings"}>
          <p className="field-hint">These change everything of the kind in {level.rooms[roomId].name}.</p>
          <FittingsPicker level={level} roomId={roomId} only={fitted} />
        </Section>
      )}
      <Section title="Turn">
        <div className="button-row">
          <Button onClick={() => editor.rotateFurniture(id, 1)} data-testid="furniture-rotate-left">
            <RefreshIcon width={16} height={16} style={{ transform: "scaleX(-1)" }} /> Left
          </Button>
          <Button onClick={() => editor.rotateFurniture(id, -1)} data-testid="furniture-rotate-right">
            <RefreshIcon width={16} height={16} /> Right
          </Button>
        </div>
        <p className="field-hint">Shift+R turns it; arrow keys nudge it 50 mm (Shift for 500 mm).</p>
      </Section>
      <Section title="Size">
        <div className="field-row">
          <NumberField label="Width" value={item.width} {...MM_FIELD} testId="furniture-width" onCommit={(width) => update({ width })} />
          <NumberField label="Depth" value={item.depth} {...MM_FIELD} testId="furniture-depth" onCommit={(depth) => update({ depth })} />
        </div>
        <NumberField label="Height" value={item.height} {...MM_FIELD} testId="furniture-height" onCommit={(height) => update({ height })} />
        {mountOf(item.kind) === "wall" && <NumberField label="Height off the floor" value={wallFoot(item)} {...MM_FIELD} testId="furniture-elevation" onCommit={(elevation) => update({ elevation })} />}
      </Section>
      <div className="card-footer">
        <Button variant="danger" className="btn-block" onClick={() => run({ type: "deleteFurniture", furnitureId: id })} data-testid="delete-furniture">
          <TrashIcon width={18} height={18} /> Delete
        </Button>
      </div>
    </InspectorFrame>
  );
}
