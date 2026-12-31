/**
 * Colour tokens for code that can't read CSS: the Konva plan, the three.js
 * scene and 3D stills. These mirror src/app/tokens.css exactly;
 * tests/design/tokens.test.ts fails if the two drift. DESIGN.md says how
 * each is used.
 */
export const COLOR = {
  bg: "#2b2148",
  canvas: "#3a2d57",
  surface: "#1d162f",
  "surface-2": "#2a2042",
  "surface-3": "#3a2d55",
  paper: "#f6f1ea",
  line: "#3f3259",
  "line-strong": "#5b4a78",
  ink: "#f9f4fb",
  "ink-2": "#d2c7dd",
  "ink-3": "#b3a5c4",
  "ink-disabled": "#7d7092",
  "on-brand": "#1c1430",
  brand: "#ffffff",
  "brand-hover": "#f3e3e8",
  "brand-soft": "#3a2d55",
  accent: "#ffb08c",
  "accent-ink": "#ffc3a6",
  "accent-soft": "#4b3049",
  "accent-line": "#9a6467",
  handle: "#4fa3ff",
  danger: "#ff8f86",
  "danger-soft": "#4c2338",
  "danger-line": "#8a4152",
  "danger-ink": "#ffb9b3",
  warning: "#f7c46c",
  "warning-soft": "#43321f",
  "warning-line": "#7b5f35",
  "warning-ink": "#fbdca6",
  media: "#4b3b66",
  sky: "#8a4f7d",
  "dusk-top": "#2b2350",
  "dusk-mid": "#8a4f7d",
  "dusk-low": "#f0966f",
  "plan-accent": "#c9471a",
  "plan-ink": "#1c1430",
  "plan-ink-2": "#55496b",
  "grid-dot": "#54457a",
  "room-paper": "#f7f4ec",
  "room-living": "#f0dfc4",
  "room-kitchen": "#f4dd97",
  "room-bedroom": "#f2cbbe",
  "room-primary-bedroom": "#ecbbaa",
  "room-office": "#dad0c5",
  "room-bathroom": "#c7dcee",
  "room-wc": "#d5e4f0",
  "room-utility": "#d1cfd2",
  "room-storage": "#e6e0e6",
  "room-garage": "#d8d6dc",
  "room-hall": "#eae4d8",
  "room-other": "#e8e5dd",
} as const;

/** The evening sky, top to horizon (--dusk in tokens.css). */
export const DUSK_SKY = [COLOR["dusk-top"], COLOR["dusk-mid"], COLOR["dusk-low"]] as const;

export type ColorToken = keyof typeof COLOR;

/** The UI typeface stack before next/font's family name is known (server, tests). */
export const FALLBACK_SANS = "Inter, ui-sans-serif, system-ui, sans-serif";

/** The display face (room names on a plan, titles on saved pictures) before next/font's family name is known. */
export const FALLBACK_DISPLAY = "Sora, ui-sans-serif, system-ui, sans-serif";
