"use client";

import { useId } from "react";
import { DEFAULT_INTERIOR_STYLE } from "@/domain/design/renderRequest";
import { furnitureInRoom } from "@/domain/furniture/layout";
import { FITTING_LABEL, FITTING_TITLE, fittingKeys, fittingsIn, METAL_LOOK, TILE_SHADE, type FittingKey } from "@/domain/interior/fittings";
import { roomFittingsSchema } from "@/domain/plan/schema";
import type { Level } from "@/domain/plan/types";
import { useProjectState } from "../../state/editor";
import { run } from "./frame";

/** A small front view of each sort of door and handle, drawn in lines. */
const DRAWN: Partial<Record<FittingKey, Record<string, string>>> = {
  doors: {
    slab: "",
    shaker: "M9 8h10v12H9z",
    panelled: "M8 7h12v14H8z M11 10h6v8h-6z",
    reeded: "M8 4v20 M11 4v20 M14 4v20 M17 4v20 M20 4v20",
    slatted: "M7.5 4v20 M9 4v20 M12.5 4v20 M14 4v20 M17.5 4v20 M19 4v20",
  },
  handles: { bar: "M10 8h8", rail: "M5 5.5h18", knob: "M18 9a1 1 0 1 0 2 0a1 1 0 1 0-2 0", cup: "M10 11a4 3.5 0 0 1 8 0z", none: "" },
  sink: { steel: "M7 11h14v8H7z M14 15v.1", double: "M5 11h10v8H5z M17 11h6v8h-6z", belfast: "M5 9h18v12H5z M5 12h18", black: "M7 11h14v8H7z M8 13h12 M8 15h12 M8 17h12" },
  tap: { arc: "M10 23V11a4 4 0 0 1 8 0v3", square: "M10 23V8h9v4", bridge: "M8 23v-6h12v6 M14 17V10a3 3 0 0 1 6 0v2", spring: "M10 23V9a4 4 0 0 1 8 0v5 M16 14h4v4h-4z M8 12h4 M8 15h4" },
};
const shadeOf = (key: FittingKey, choice: string): string | undefined =>
  key === "metal" ? METAL_LOOK[choice as keyof typeof METAL_LOOK].shade : key === "tiles" || key === "splashback" ? (TILE_SHADE[choice as keyof typeof TILE_SHADE] ?? { glass: "#b9c8c2", steel: "#a9adb0" }[choice]) : undefined;

/** A kitchen's or a bathroom's fitted parts: what each comes in, with what the room's style has until one is chosen. */
export function FittingsPicker({ level, roomId, only }: { level: Level; roomId: string; only?: readonly FittingKey[] }) {
  const house = useProjectState((s) => s.appearance?.interiorStyle) ?? DEFAULT_INTERIOR_STYLE;
  const room = level.rooms[roomId];
  const keys = fittingKeys(room.type, new Set(furnitureInRoom(level, roomId).map((f) => f.kind))).filter((k) => !only || only.includes(k));
  const shown = fittingsIn(room, room.interiorStyle ?? house);
  return (
    <>
      {keys.map((key) => (
        <Choice key={key} part={key} value={room.fittings?.[key] ?? null} shown={shown[key]} onChange={(choice) => run({ type: "updateRoom", roomId, changes: { fittings: { [key]: choice } } })} />
      ))}
    </>
  );
}

function Choice({ part, value, shown, onChange }: { part: FittingKey; value: string | null; shown: string; onChange: (choice: string | null) => void }) {
  const id = useId();
  const labels = FITTING_LABEL[part] as Record<string, string>;
  const drawn = DRAWN[part];
  return (
    <div className="field" data-testid={`fitting-${part}`}>
      <span className="field-label" id={id}>
        {FITTING_TITLE[part]} {value ? null : <span className="swatch-value">{labels[shown]}, to go with the style</span>}
      </span>
      <div className="swatch-grid" role="group" aria-labelledby={id}>
        {roomFittingsSchema.shape[part].unwrap().options.map((choice) => {
          const shade = shadeOf(part, choice);
          return (
            <button key={choice} type="button" aria-pressed={value === choice} className={value === choice ? "is-active" : undefined} onClick={() => onChange(value === choice ? null : choice)} data-testid={`fitting-${part}-${choice}`}>
              {shade && <span className="swatch" style={{ background: shade }} aria-hidden />}
              {drawn && (
                <svg width={28} height={28} viewBox="0 0 28 28" fill="none" stroke="currentColor" strokeWidth={1.3} aria-hidden>
                  {(part === "doors" || part === "handles") && <path d="M5 4h18v20H5z" opacity={0.55} />}
                  <path d={drawn[choice]} />
                </svg>
              )}
              {labels[choice]}
            </button>
          );
        })}
      </div>
    </div>
  );
}
