"use client";

import { FURNITURE_CATALOG } from "@/domain/furniture/catalog";
import { designById, designsFor, usualDesign } from "@/domain/furniture/designs";
import type { FurnitureKind } from "@/domain/plan/types";
import { INTERIOR_STYLE_LABEL, type InteriorStyle } from "@/domain/project/schema";
import { designThumb } from "../../rendering/assets/manifest";
import { FurnitureArt } from "./FurnitureArt";

/** A picture of the design a kind has in a style, or its plan symbol where it has none. */
export function PieceArt({ kind, style, design, size = 48 }: { kind: FurnitureKind; style: InteriorStyle; design?: string; size?: number }) {
  const thumb = designThumb((designById(design) ?? usualDesign(kind, style))?.id);
  if (!thumb) return <FurnitureArt kind={kind} size={size} />;
  // eslint-disable-next-line @next/next/no-img-element -- small static pictures, already sized
  return <img src={thumb} alt="" width={size} height={size} loading="lazy" className="piece-art" />;
}

/** The designs a kind comes in, the style's own first. The first choice follows the room's style. */
export function DesignPicker({ kind, style, value, onChange }: { kind: FurnitureKind; style: InteriorStyle; value: string | undefined; onChange: (design: string | null) => void }) {
  const designs = designsFor(kind, style);
  if (designs.length < 2) return null;
  const option = (id: string | null, label: string, hint: string) => (
    <button
      key={id ?? "usual"}
      type="button"
      role="radio"
      aria-checked={(value ?? null) === id}
      title={hint}
      className={`design-option${(value ?? null) === id ? " is-active" : ""}`}
      onClick={() => onChange(id)}
      data-testid={`design-${id ?? "usual"}`}
    >
      <PieceArt kind={kind} style={style} design={id ?? undefined} size={64} />
      <span>{label}</span>
    </button>
  );
  return (
    <div className="design-options" role="radiogroup" aria-label={`${FURNITURE_CATALOG[kind].label} designs`} data-testid="design-picker">
      {option(null, "Room's style", `Whichever goes with the room: ${INTERIOR_STYLE_LABEL[style]} now`)}
      {designs.map((d) => option(d.id, d.label, `${d.label}. Suits ${d.styles.length > 5 ? "any style" : d.styles.map((s) => INTERIOR_STYLE_LABEL[s]).join(", ")}`))}
    </div>
  );
}
