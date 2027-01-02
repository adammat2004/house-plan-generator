"use client";

import { EXTERIOR_PRESET_GROUPS, EXTERIOR_PRESETS, effectiveRoofPitch, matchingPreset, takesWallColour } from "@/domain/project/exterior";
import { ROOF_PROFILE_LABEL, WALL_COLOUR_LABEL as CATALOG_WALL_COLOUR_LABEL } from "@/domain/exterior/catalog";
import {
  DEFAULT_APPEARANCE,
  DOOR_COLOURS,
  EXTERIOR_FINISHES,
  FRAME_FINISHES,
  ROOF_FINISHES_FOR,
  ROOF_PITCH_RANGE,
  WALL_COLOURS,
  type Appearance,
  type DoorColour,
  type ExteriorFinish,
  type FrameFinish,
  type RoofFinish,
  type WallColour,
} from "@/domain/project/schema";
import { Button, SegmentedControl } from "@/components/ui/controls";
import { DOOR_COLOUR, EXTERIOR, FRAMES, OAK_FRAME, ROOF, WALL_COLOUR } from "@/editor/rendering/three/exteriorPalette";
import { StyleArt } from "./StyleArt";
import { editor, useProjectState, useSessionState } from "../../state/editor";

const EXTERIOR_LABEL: Record<ExteriorFinish, string> = {
  white_render: "White render",
  brick: "Brick",
  painted_brick: "Painted brick",
  timber: "Timber cladding",
  stone: "Stone",
  dark_render: "Dark render",
  weatherboard: "Weatherboard",
  limestone: "Limestone",
  charred_timber: "Black timber",
  metal: "Dark metal",
  concrete: "Concrete",
  half_timbered: "Half-timbered",
  plaster_posts: "Plaster and posts",
  logs: "Logs",
};
const EXTERIOR_SWATCH: Record<ExteriorFinish, string> = {
  white_render: EXTERIOR.white_render,
  brick: "repeating-linear-gradient(0deg, #9d5b43 0 7px, #d8cfc2 7px 8px)",
  painted_brick: "repeating-linear-gradient(0deg, #f1eee7 0 7px, #c9c5bd 7px 8px)",
  timber: "repeating-linear-gradient(90deg, #8a6847 0 6px, #4e3a28 6px 7px)",
  stone: "repeating-linear-gradient(0deg, #b9b1a3 0 8px, #8c867b 8px 9px)",
  dark_render: EXTERIOR.dark_render,
  weatherboard: "repeating-linear-gradient(0deg, #f1eee7 0 5px, #c9c5bd 5px 6px)",
  limestone: "repeating-linear-gradient(0deg, #ddd1b8 0 11px, #bfb298 11px 12px)",
  charred_timber: "repeating-linear-gradient(90deg, #34302e 0 6px, #171514 6px 7px)",
  metal: "repeating-linear-gradient(90deg, #4d545a 0 12px, #6d757c 12px 13px)",
  concrete: EXTERIOR.concrete,
  half_timbered: `repeating-linear-gradient(90deg, ${OAK_FRAME} 0 3px, #eadfc4 3px 12px)`,
  plaster_posts: `repeating-linear-gradient(90deg, ${OAK_FRAME} 0 2px, #f1eee7 2px 18px)`,
  logs: "repeating-linear-gradient(0deg, #6e4c26 0 1px, #b08046 4px, #8a6030 8px)",
};
const WALL_COLOUR_LABEL: Record<WallColour, string> = CATALOG_WALL_COLOUR_LABEL;
const FRAME_LABEL: Record<FrameFinish, string> = { black: "Black", white: "White", oak: "Oak", grey: "Grey", bronze: "Bronze" };
const DOOR_LABEL: Record<DoorColour, string> = { white: "White", black: "Black", navy: "Navy", green: "Green", red: "Red", yellow: "Yellow", oak: "Oak" };
export const ROOF_LABEL: Record<RoofFinish, string> = { membrane: "Flat membrane", zinc: "Zinc", slate: "Slate", tile: "Clay tile", shingle: "Shingle", copper: "Copper", thatch: "Thatch", living: "Living roof" };

export function Swatches<T extends string>({ label, options, value, names, swatch, onPick, testPrefix }: { label: string; options: readonly T[]; value: T | undefined; names: Record<T, string>; swatch: Record<T, string>; onPick: (v: T) => void; testPrefix: string }) {
  return (
    <>
      <h3 className="detail-heading">{label}</h3>
      <div className="finish-grid" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button key={o} type="button" role="radio" aria-checked={value === o} className={value === o ? "is-active" : undefined} onClick={() => onPick(o)} data-testid={`${testPrefix}-${o}`}>
            <span className="finish-swatch" style={{ background: swatch[o] }} aria-hidden />
            {names[o]}
          </button>
        ))}
      </div>
    </>
  );
}

/** The house's whole outside look: style cards first, then the single choices behind them. */
export function ExteriorLook() {
  const appearance: Appearance = useProjectState((s) => s.appearance) ?? DEFAULT_APPEARANCE;
  const undoDepth = useSessionState((s) => s.view3d.lookUndoDepth);
  const roofForm = appearance.roofForm ?? "flat";
  const active = matchingPreset(appearance);
  const range = roofForm === "flat" ? null : ROOF_PITCH_RANGE[roofForm];
  const pitch = effectiveRoofPitch(appearance);
  return (
    <>
      <h3 className="detail-heading">Style</h3>
      <div className="preset-groups" role="radiogroup" aria-label="House style">
      {EXTERIOR_PRESET_GROUPS.map((group) => (
      <div key={group.label} className="preset-group">
      <h4 className="preset-group-name">{group.label}</h4>
      <div className="preset-grid">
        {group.ids.map((id) => (
          <button key={id} type="button" role="radio" aria-checked={active === id} className={active === id ? "is-active" : undefined} onClick={() => editor.applyExteriorPreset(id)} data-testid={`preset-${id}`}>
            <StyleArt id={id} className="preset-art" />
            <span className="preset-name">{EXTERIOR_PRESETS[id].label}</span>
            <span className="preset-blurb">{EXTERIOR_PRESETS[id].blurb}</span>
          </button>
        ))}
      </div>
      </div>
      ))}
      </div>
      {undoDepth > 0 && (
        <Button variant="ghost" onClick={() => editor.undoLook()} data-testid="undo-look">
          Undo last style change
        </Button>
      )}

      <Swatches label="Outside walls" options={EXTERIOR_FINISHES} value={appearance.exterior} names={EXTERIOR_LABEL} swatch={EXTERIOR_SWATCH} onPick={(exterior) => editor.setExterior({ exterior })} testPrefix="exterior" />
      {takesWallColour(appearance.exterior) && (
        <Swatches label="Wall colour" options={WALL_COLOURS} value={appearance.wallColour} names={WALL_COLOUR_LABEL} swatch={WALL_COLOUR} onPick={(wallColour) => editor.setExterior({ wallColour })} testPrefix="wall-colour" />
      )}
      <Swatches label="Window frames" options={FRAME_FINISHES} value={appearance.frames} names={FRAME_LABEL} swatch={FRAMES} onPick={(frames) => editor.setExterior({ frames })} testPrefix="frames" />
      <Swatches label="Front door" options={DOOR_COLOURS} value={appearance.doorColour ?? "white"} names={DOOR_LABEL} swatch={DOOR_COLOUR} onPick={(doorColour) => editor.setExterior({ doorColour })} testPrefix="door" />

      <h3 className="detail-heading">Roof shape</h3>
      <SegmentedControl
        label="Roof shape"
        value={roofForm}
        options={[
          { value: "hipped", label: "Hipped" },
          { value: "gabled", label: "Gabled" },
          { value: "flat", label: "Flat" },
        ]}
        onChange={(form) => editor.setExterior({ roofForm: form })}
        testIdPrefix="roof-form"
      />
      {roofForm === "hipped" && (
        <>
          <h3 className="detail-heading">Hips</h3>
          <SegmentedControl
            label="Hips"
            value={appearance.roofProfile ?? "plain"}
            options={[
              { value: "plain", label: "Plain" },
              { value: "mansard", label: ROOF_PROFILE_LABEL.mansard },
              { value: "gablet", label: ROOF_PROFILE_LABEL.gablet },
            ]}
            onChange={(profile) => editor.setExterior({ roofProfile: profile === "plain" ? undefined : profile })}
            testIdPrefix="roof-profile"
          />
        </>
      )}
      {roofForm === "gabled" && (
        <>
          <h3 className="detail-heading">Gable ends</h3>
          <SegmentedControl
            label="Gable ends face"
            value={appearance.gableFacing ?? "auto"}
            options={[
              { value: "auto", label: "Longest way" },
              { value: "front", label: "To the street" },
              { value: "sides", label: "To the sides" },
            ]}
            onChange={(facing) => editor.setExterior({ gableFacing: facing === "auto" ? undefined : facing })}
            testIdPrefix="gable-facing"
          />
        </>
      )}
      {range && pitch !== undefined && (
        <>
          <h3 className="detail-heading">Roof pitch</h3>
          <div className="position-row">
            <input type="range" min={range.min} max={range.max} step={1} value={pitch} aria-label="Roof pitch" onChange={(e) => editor.setExterior({ roofPitch: Number(e.currentTarget.value) })} data-testid="roof-pitch" />
            <output className="position-value">{pitch}°</output>
          </div>
        </>
      )}
      <h3 className="detail-heading">Eaves</h3>
      <SegmentedControl
        label="Eaves"
        value={appearance.eaves ?? "usual"}
        options={[
          { value: "slim", label: "Slim" },
          { value: "usual", label: "Usual" },
          { value: "deep", label: "Deep" },
        ]}
        onChange={(eaves) => editor.setExterior({ eaves: eaves === "usual" ? undefined : eaves })}
        testIdPrefix="eaves"
      />
      <h3 className="detail-heading">Details</h3>
      <SegmentedControl
        label="Details"
        value={appearance.trim ?? "none"}
        options={[
          { value: "none", label: "Plain" },
          { value: "classical", label: "Classical" },
          { value: "rafters", label: "Rafters" },
        ]}
        onChange={(trim) => editor.setExterior({ trim: trim === "none" ? undefined : trim })}
        testIdPrefix="trim"
      />
      <Swatches label="Roof" options={ROOF_FINISHES_FOR[roofForm]} value={appearance.roof} names={ROOF_LABEL} swatch={ROOF} onPick={(roof) => editor.setExterior({ roof })} testPrefix="roof" />
    </>
  );
}
