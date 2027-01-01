import { COLOR, FALLBACK_SANS, FALLBACK_DISPLAY } from "@/design/tokens";
import type { FloorMaterial } from "@/domain/plan/types";

let fontStack: string | null = null;
let displayStack: string | null = null;

/**
 * The UI typeface for canvas text. next/font gives Inter a generated family
 * name, so read the real stack from the --font-sans token once it's on the page.
 */
function planFont(): string {
  if (fontStack) return fontStack;
  if (typeof document === "undefined") return FALLBACK_SANS;
  const value = getComputedStyle(document.documentElement).getPropertyValue("--font-sans").trim();
  if (!value) return FALLBACK_SANS;
  fontStack = value;
  return fontStack;
}

/**
 * The display face for room names on the plan (Sora), from the
 * --font-display token. A page may show nothing in the weight the canvas
 * uses, so callers wait on `loadPlanFont()`.
 */
export function planDisplay(): string {
  if (displayStack) return displayStack;
  if (typeof document === "undefined") return FALLBACK_DISPLAY;
  const value = getComputedStyle(document.documentElement).getPropertyValue("--font-display").trim();
  if (!value) return FALLBACK_DISPLAY;
  displayStack = value;
  return displayStack;
}

/**
 * Loads the plan's display face. `document.fonts.ready` never fetches a face that
 * nothing in the page uses, so ask for it by name; resolves either way
 * (offline or blocked, labels lay out in the fallback).
 */
export function loadPlanFont(): Promise<void> {
  if (typeof document === "undefined" || !document.fonts?.load) return Promise.resolve();
  return document.fonts.load(`600 14px ${planDisplay()}`).then(
    () => undefined,
    () => undefined,
  );
}

/**
 * Plan colours. The house is drawn pale with dark walls whatever the app
 * around it looks like, so a plan on screen, in a thumbnail and in a saved
 * picture is the same drawing; the single accent marks what is selected or
 * being edited. What's drawn beside the house, straight on the canvas, is
 * coloured by where it's drawn: see SURROUND.
 */
export const PLAN_THEME = {
  paper: COLOR.paper,
  roomFill: "#efece6",
  wallFill: COLOR["plan-ink"],
  wallStroke: "#120b24",
  /** The soft shadow walls cast on the floor beside them. */
  wallShadow: "rgba(24, 22, 18, 0.32)",
  /** Window frames, sills and door leaves. */
  frame: "#fbfaf7",
  /** A door's swing, quieter than the door. */
  swing: "#8e918d",
  openingStroke: "#2a2e31",
  glazing: "#8fa9bc",
  roomLabel: COLOR["plan-ink"],
  roomArea: COLOR["plan-ink-2"],
  dimension: "#3f4441",
  dimensionSelection: COLOR["plan-accent"],
  accent: COLOR["plan-accent"],
  accentSoft: "rgba(201, 71, 26, 0.12)",
  hover: "rgba(201, 71, 26, 0.45)",
  error: "#b3123f",
  errorSoft: "rgba(179, 18, 63, 0.16)",
  /** A room brushed with Erase: nearly paper, so it reads as cleared. */
  erased: "rgba(247, 244, 236, 0.82)",
  valid: COLOR["plan-accent"],
  validSoft: "rgba(201, 71, 26, 0.2)",
  /** Drawing annotations such as GARDEN and STREET. */
  annotation: COLOR["plan-ink-2"],
  glass: "#e6eff6",
  houseShadow: "rgba(40, 38, 30, 0.16)",
  furnitureStroke: "#5f6461",
  /** Furniture's shadow on the floor, offset to the south-east; no blur. */
  furnitureShadow: "rgba(40, 34, 26, 0.16)",
  rugStroke: "rgba(95, 100, 97, 0.35)",
  /** The floor below, faded under the one being drawn. */
  underlay: "rgba(31, 35, 38, 0.18)",
  /** The floor below on the schematic plan: its walls' outline only. */
  underlayLine: "rgba(28, 20, 48, 0.35)",
  /** The dashed edge inside a room with no use yet. */
  untypedEdge: "rgba(28, 20, 48, 0.4)",
  /** A room under the pointer on the schematic plan: its colour a shade deeper. */
  hoverWash: "rgba(28, 20, 48, 0.06)",
  /** Dots on a saved plan's paper. */
  gridDot: "#dcd3c8",
  /** Terrace and path, dashed, round the schematic plan. */
  siteOutline: "rgba(28, 20, 48, 0.3)",
  /** The walls as they are, dashed, under an option on show. */
  ghost: "rgba(201, 71, 26, 0.75)",
  /** The outline of the floor above, dashed. */
  floorAbove: "rgba(31, 35, 38, 0.55)",
  stairFill: "#f8f6f1",
  stairStroke: "#4a4f4c",
  labelHalo: "rgba(255, 255, 255, 0.8)",
  /** Behind room names on the plan. */
  labelPill: "rgba(255, 255, 255, 0.84)",
  get fontFamily(): string {
    return planFont();
  },
  /** Room names on the schematic plan. */
  get displayFamily(): string {
    return planDisplay();
  },
} as const;

/** The colours of what's drawn round the house rather than on it. */
export interface Surround {
  paper: string;
  gridDot: string;
  houseShadow: string;
  /** Drawing annotations and overall sizes. */
  annotation: string;
  dimension: string;
  dimensionSelection: string;
  siteOutline: string;
  floorAbove: string;
}

const T = PLAN_THEME;

/** On a saved picture's paper, or on the lawn of the furnished plan. */
const ON_PAPER: Surround = { paper: T.paper, gridDot: T.gridDot, houseShadow: T.houseShadow, annotation: T.annotation, dimension: T.dimension, dimensionSelection: T.dimensionSelection, siteOutline: T.siteOutline, floorAbove: T.floorAbove };

/** On screen the house stands on the evening-dark canvas, with a warm glow round it. */
export const SURROUND: Record<"saved" | "schematic" | "furnished", Surround> = {
  saved: ON_PAPER,
  schematic: {
    paper: COLOR.canvas,
    gridDot: COLOR["grid-dot"],
    houseShadow: "rgba(255, 176, 140, 0.42)",
    annotation: COLOR["ink-3"],
    dimension: COLOR["ink-2"],
    dimensionSelection: COLOR.accent,
    siteOutline: "rgba(249, 244, 251, 0.34)",
    floorAbove: "#e07b4c",
  },
  furnished: { ...ON_PAPER, paper: COLOR.canvas, gridDot: COLOR["grid-dot"] },
};

/** Decorative site planting around the house. Not part of the plan. */
export const SITE_THEME = {
  canopy: ["#7f9467", "#8a9d70", "#93a57a", "#778c5f"],
  canopyLight: "rgba(189, 208, 154, 0.45)",
  canopyEdge: "rgba(62, 76, 46, 0.35)",
  treeShadow: "rgba(46, 52, 32, 0.16)",
  lawn: "#b9c79b",
  hedge: "#7c9163",
  hedgeEdge: "#6a7f53",
  hedgeShadow: "rgba(46, 52, 32, 0.16)",
  gravel: "#e3dccd",
  paving: "#ebe5da",
  pavingJoint: "#cfc7b8",
  /** What patios and driveways are laid in, and the roof of a garage standing apart. */
  surface: { paving: "#ebe5da", brick: "#d9b3a2", gravel: "#e3dccd", tarmac: "#c3c3c1", concrete: "#dcdad4", decking: "#dcc3a1" },
  outbuilding: "#d9d3c8",
  outbuildingLine: "#8b857a",
  /** What the rest of the garden's drawn in; see scene/gardenDrawing.ts. */
  thing: { water: "#a3cfd8", edge: "#e6dfd1", timber: "#c39a6b", metal: "#7d7a74", stone: "#cfc7b9", roof: "#d9d3c8", glass: "#d6e4e2", soil: "#a88b6c", plant: "#7f9467", flower: "#b99ac4", court: "#c98a70", green: "#9db583", chalk: "#fbf8f1", fire: "#e39a4f" },
} as const;

/** Floor finishes as drawn on the plan in Designs (light enough for labels). */
export const MATERIAL_FILL: Record<FloorMaterial, string> = {
  timber: "#e6d2b5",
  boards: "#e8d6bb",
  tile: "#ebe8e1",
  stone: "#ddd6c8",
  carpet: "#e4dfd5",
  concrete: "#dfddd8",
  vinyl: "#ece4d4",
};

/** Swatches for choosing a finish: the material's own colour. */
export const MATERIAL_SWATCH: Record<FloorMaterial, string> = {
  timber: "#c1915f",
  boards: "#c99d6c",
  tile: "#d8d4cb",
  stone: "#b9b09f",
  carpet: "#a9a397",
  concrete: "#bdbbb5",
  vinyl: "#d4c7ad",
};


