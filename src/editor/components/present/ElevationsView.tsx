"use client";

import { useId, useMemo } from "react";
import { DownloadIcon } from "@/components/ui/icons";
import { lightFacing } from "@/domain/exterior/catalog";
import { takesWallColour, effectiveRoofPitch } from "@/domain/project/exterior";
import type { WallColour } from "@/domain/plan/types";
import { DEFAULT_APPEARANCE, type Appearance } from "@/domain/project/schema";
import { buildElevations, type Elevation, type ElementPiece } from "../../rendering/drawing/elevations";
import { DOOR_COLOUR, EXTERIOR, FRAMES, OAK_FRAME, ROOF, WALL_COLOUR } from "../../rendering/three/exteriorPalette";
import { useDocumentState, useProjectState } from "../../state/editor";
import { exportPdf } from "../shell/drawingExports";

const MARGIN = 0.6;

type Finish = Appearance["exterior"];

/** The colours an elevation is painted in. */
interface Palette {
  /** A facing's fill: its colour where painted, else the finish's own. With no finish, the house's. */
  facing: (finish?: Finish, colour?: WallColour) => string;
  /** The finish a wall with none of its own shows. */
  houseFinish: Finish;
  roof: string;
  frame: string;
  door: string;
}

const GLASS = "#c9dce6";
const DECK = "#b99b78";
const POT = "#9b5a45";

/** Faint coursing over textured facings, so brick, timber, weatherboard and stone read as such even in a pale colour. Metres. */
function FinishPatterns({ prefix }: { prefix: string }) {
  const line = { stroke: "rgba(30,30,30,0.28)", strokeWidth: 0.018 };
  return (
    <defs>
      <pattern id={`${prefix}-brick`} width={0.6} height={0.3} patternUnits="userSpaceOnUse">
        <path d="M0 0.15H0.6M0 0.3H0.6M0.3 0V0.15M0 0.15V0.3M0.6 0.15V0.3" fill="none" {...line} />
      </pattern>
      <pattern id={`${prefix}-timber`} width={0.18} height={1} patternUnits="userSpaceOnUse">
        <path d="M0.18 0V1" fill="none" {...line} />
      </pattern>
      <pattern id={`${prefix}-frame`} width={0.9} height={1.35} patternUnits="userSpaceOnUse">
        <path d="M0.06 0V1.35M0 0.06H0.9" fill="none" stroke={OAK_FRAME} strokeWidth={0.11} />
      </pattern>
      <pattern id={`${prefix}-boards`} width={1} height={0.2} patternUnits="userSpaceOnUse">
        <path d="M0 0.2H1" fill="none" {...line} />
      </pattern>
      <pattern id={`${prefix}-stone`} width={1.2} height={0.5} patternUnits="userSpaceOnUse">
        <path d="M0 0.25H1.2M0 0.5H1.2M0.45 0V0.25M1.0 0V0.25M0.2 0.25V0.5M0.75 0.25V0.5" fill="none" {...line} />
      </pattern>
    </defs>
  );
}

/** A garage door, and the lines between its sections. */
const GARAGE = "#efede7";
const SOLAR = "#1f2b45";
const GARAGE_SEAM = "#b9b6ae";
const PATTERNED: Partial<Record<Finish, "brick" | "timber" | "stone" | "boards" | "frame">> = { brick: "brick", painted_brick: "brick", timber: "timber", stone: "stone", weatherboard: "boards", limestone: "stone", charred_timber: "timber", metal: "timber", half_timbered: "frame", plaster_posts: "frame", logs: "boards" };

function ElevationDrawing({ elevation, palette }: { elevation: Elevation; palette: Palette }) {
  const prefix = useId().replace(/:/g, "");
  const { u0, u1, top } = elevation.extent;
  const width = u1 - u0 + MARGIN * 2;
  const height = top + MARGIN * 2;
  const x = (u: number) => u - u0 + MARGIN;
  const y = (z: number) => top - z + MARGIN;
  const rect = (r: { u0: number; u1: number; z0: number; z1: number }) => ({ x: x(r.u0), y: y(r.z1), width: r.u1 - r.u0, height: r.z1 - r.z0 });
  const far = (a: { depth: number }, b: { depth: number }) => b.depth - a.depth;
  const texture = (finish: Finish) => PATTERNED[finish];
  const piece = (p: ElementPiece, i: number) => {
    const facing = p.finish ?? ((p.element === "dormer" || p.element === "bay") && lightFacing(palette.houseFinish) !== palette.houseFinish ? lightFacing(palette.houseFinish) : undefined);
    const fill =
      p.paint === "cladding" ? palette.facing(facing) : p.paint === "deck" ? DECK : p.paint === "pot" ? POT : p.paint === "glass" ? GLASS : p.paint === "roof" ? palette.roof : p.paint === "solar" ? SOLAR : palette.frame;
    const finish = p.paint === "cladding" ? (facing ?? palette.houseFinish) : null;
    const pattern = finish && texture(finish);
    return (
      <g key={`p${p.element}${p.front}${i}`} className={`elevation-element elevation-${p.element}`} data-element={p.element}>
        <rect {...rect(p)} fill={fill} className={`elevation-piece elevation-piece-${p.paint}`} />
        {pattern && <rect {...rect(p)} fill={`url(#${prefix}-${pattern})`} />}
      </g>
    );
  };
  const roofOutline = (r: { points: Array<{ u: number; z: number }> }) => r.points.map((p) => `${x(p.u)},${y(p.z)}`).join(" ");
  /** Element pieces and small roofs, painted far first. */
  const elementLayer = (front: boolean) =>
    [...elevation.elements.filter((e) => e.front === front).map((p, i) => ({ depth: p.depth, node: piece(p, i) })), ...elevation.elementRoofs.filter((r) => r.front === front).map((r, i) => ({ depth: r.depth, node: <polygon key={`er${front}${i}`} points={roofOutline(r)} fill={palette.roof} className={`elevation-roof elevation-element elevation-${r.element}`} data-element={r.element} /> }))]
      .sort(far)
      .map((item) => item.node);
  return (
    <figure className="elevation" data-testid="elevation">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={elevation.title}>
        <FinishPatterns prefix={prefix} />
        <line x1={0} x2={width} y1={y(0)} y2={y(0)} className="elevation-ground" />
        {/* Porches, chimneys and dormers on the other sides first: the house covers what it hides of them. */}
        {elementLayer(false)}
        {[...elevation.walls].sort(far).map((w, i) => {
          const pattern = texture(w.finish ?? palette.houseFinish);
          return (
            <g key={`w${i}`}>
              <rect {...rect(w)} fill={palette.facing(w.finish, w.colour)} className="elevation-wall" data-finish={w.finish ?? palette.houseFinish} />
              {pattern && <rect {...rect(w)} fill={`url(#${prefix}-${pattern})`} />}
            </g>
          );
        })}
        {[...elevation.bands].sort(far).map((b, i) => (
          <rect key={`b${i}`} {...rect(b)} fill={palette.roof} className="elevation-band" />
        ))}
        {[...elevation.roofs].sort(far).map((r, i) => (
          <polygon key={`r${i}`} points={roofOutline(r)} fill={palette.roof} className="elevation-roof" />
        ))}
        {[...elevation.openings].sort(far).map((o, i) => (
          <g key={`o${i}`}>
            {o.shutters.map((s, j) => (
              <rect key={j} {...rect(s)} fill={palette.door} className="elevation-shutter" />
            ))}
            {o.outline ? <polygon points={o.outline.map((p) => `${x(p.u)},${y(p.z)}`).join(" ")} fill={GLASS} stroke={palette.frame} strokeWidth={0.06} className="elevation-window" data-style={o.style} /> : <rect {...rect(o)} fill={o.garage ? GARAGE : o.kind === "door" && !o.glazed ? palette.door : GLASS} stroke={palette.frame} strokeWidth={0.06} className={`elevation-${o.kind}`} data-style={o.style} />}
            {o.bars.map((b, j) => (
              <rect key={`bar${j}`} {...rect(b)} fill={o.garage ? GARAGE_SEAM : palette.frame} className="elevation-bar" />
            ))}
          </g>
        ))}
        {/* Those on this side stand in front of its walls and roof. */}
        {elementLayer(true)}
      </svg>
      <figcaption>{elevation.title}</figcaption>
    </figure>
  );
}

/** The house's four elevations, drawn from the plan with its current roof, pitch and finishes, each wall's own facing, window styles and shutters, and its porches, chimneys and dormers. Read only. */
export function ElevationsView() {
  const plan = useDocumentState((s) => s.history.present);
  const stored = useProjectState((s) => s.appearance);
  const appearance = useMemo(() => ({ ...DEFAULT_APPEARANCE, ...stored }), [stored]);
  const pitch = effectiveRoofPitch(appearance);
  const elevations = useMemo(() => buildElevations(plan, appearance.roofForm, pitch, appearance.gableFacing, appearance), [plan, appearance, pitch]);
  const palette = useMemo<Palette>(() => {
    const house = appearance.wallColour && takesWallColour(appearance.exterior) ? WALL_COLOUR[appearance.wallColour] : EXTERIOR[appearance.exterior];
    return {
      // A wall's own facing shows its own colour, or its finish's; the 3D does the same.
      facing: (finish, colour) => (!finish ? house : colour && takesWallColour(finish) ? WALL_COLOUR[colour] : EXTERIOR[finish]),
      houseFinish: appearance.exterior,
      roof: ROOF[appearance.roof],
      frame: FRAMES[appearance.frames],
      door: appearance.doorColour ? DOOR_COLOUR[appearance.doorColour] : "#7b5a40",
    };
  }, [appearance]);
  return (
    <section className="elevations-view" aria-label="Elevations" data-testid="elevations-view">
      <header>
        <h2>Elevations</h2>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => void exportPdf()} data-testid="elevations-download">
          <DownloadIcon width={16} height={16} /> Download drawings (PDF)
        </button>
      </header>
      {elevations.length === 0 ? (
        <p className="elevations-empty">Draw a closed outline for the house to see its elevations.</p>
      ) : (
        <div className="elevations-grid">
          {elevations.map((e) => (
            <ElevationDrawing key={e.side} elevation={e} palette={palette} />
          ))}
        </div>
      )}
    </section>
  );
}
