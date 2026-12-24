import type { FloorTone, FurnitureColour, WorktopMaterial } from "../plan/types";

/**
 * The colours a piece of furniture can take, its worktop, and how light a
 * wood floor is: names for the pickers and the shades 3D draws them in. The
 * plan stores only the id, as with wall paint.
 */
export const FURNITURE_COLOUR_SWATCH: Record<FurnitureColour, { label: string; shade: string }> = {
  white: { label: "White", shade: "#f1efea" },
  cream: { label: "Cream", shade: "#e9dfc9" },
  beige: { label: "Beige", shade: "#cdbda3" },
  light_grey: { label: "Light grey", shade: "#c6c7c6" },
  grey: { label: "Grey", shade: "#8b8e90" },
  charcoal: { label: "Charcoal", shade: "#4a4d50" },
  black: { label: "Black", shade: "#232425" },
  navy: { label: "Navy", shade: "#2c3e58" },
  blue: { label: "Blue", shade: "#6d8ca8" },
  sage: { label: "Sage", shade: "#9dab90" },
  green: { label: "Dark green", shade: "#3f5a49" },
  mustard: { label: "Mustard", shade: "#c4952f" },
  terracotta: { label: "Terracotta", shade: "#b5674a" },
  blush: { label: "Blush", shade: "#d9b0a5" },
  red: { label: "Red", shade: "#96352f" },
  tan: { label: "Tan", shade: "#a8713f" },
  brown: { label: "Brown", shade: "#5f4433" },
  oak: { label: "Oak", shade: "#c09a6b" },
  walnut: { label: "Walnut", shade: "#6b4a32" },
  steel: { label: "Steel", shade: "#a9adb0" },
};

export const WORKTOP_SWATCH: Record<WorktopMaterial, { label: string; shade: string; roughness: number }> = {
  white_stone: { label: "White stone", shade: "#eeece7", roughness: 0.25 },
  marble: { label: "Marble", shade: "#e3e2e0", roughness: 0.18 },
  grey_stone: { label: "Grey stone", shade: "#8f8a82", roughness: 0.35 },
  black_stone: { label: "Black stone", shade: "#2b2b2c", roughness: 0.25 },
  oak: { label: "Oak", shade: "#b98d5c", roughness: 0.6 },
  steel: { label: "Steel", shade: "#a9adb0", roughness: 0.35 },
};

/** `tint` multiplies the floor's own picture; `dot` is about what comes out. */
export const FLOOR_TONE_SWATCH: Record<FloorTone, { label: string; tint: string; dot: string }> = {
  pale: { label: "Pale", tint: "#fff3e4", dot: "#d9c3a0" },
  grey: { label: "Grey", tint: "#a9aeb8", dot: "#96897b" },
  dark: { label: "Dark", tint: "#76563f", dot: "#5e4129" },
};

/** The floors that show a tone. */
export const takesFloorTone = (material: string | null | undefined) => material === "timber" || material === "boards" || material === "vinyl";
