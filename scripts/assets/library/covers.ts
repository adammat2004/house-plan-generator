import type { Cover } from "./kit";

/** What the library's pieces are made of. Colours are what you see; the textures only add weave and grain. */

const cloth = (texture: string, size: number, roughness = 0.95) => (colour: string, part: Cover["part"] = "fabric"): Cover => ({ part, colour, texture, size, roughness });
const wood = (texture: string, size = 0.9, roughness = 0.55) => (colour: string): Cover => ({ part: "wood", colour, texture, size, roughness });

export const boucle = cloth("curly_teddy_natural", 0.24);
export const teddy = cloth("curly_teddy_natural", 0.34);
export const linen = cloth("rough_linen", 0.27);
export const velvet = cloth("velour_velvet", 0.28, 0.7);
export const corduroy = cloth("ribbed_corduroy", 0.27, 0.85);
export const herringbone = cloth("poly_wool_herringbone", 0.27);
export const knit = cloth("knitted_fleece", 0.27);
export const leather = cloth("brown_leather", 0.5, 0.45);
export const cotton = (colour: string, part: Cover["part"] = "linen"): Cover => ({ part, colour, texture: "rough_linen", size: 0.4, roughness: 0.95 });

export const OAK = wood("oak_veneer_01")("#c9a474");
export const PALE_OAK = wood("oak_veneer_01")("#dcc19a");
export const SMOKED_OAK = wood("oak_veneer_01")("#6e523b");
export const BLACK_OAK = wood("oak_veneer_01")("#2b2826");
export const WHITEWASH = wood("oak_veneer_01")("#ddd3c2");
export const WALNUT = wood("walnut_veneer")("#7a5236");
export const DARK_WOOD = wood("walnut_veneer", 0.9, 0.4)("#4a2c1d");
export const RUSTIC = wood("wood_table_worn", 1.2, 0.75)("#8f6641");
export const paint = (colour: string): Cover => ({ part: "wood", colour, roughness: 0.5 });
export const RATTAN: Cover = { part: "wood", colour: "#ffffff", texture: "art:cane", size: 0.16, roughness: 0.8 };
export const rattan = (colour: string): Cover => ({ ...RATTAN, colour });

export const metal = (colour: string, roughness = 0.35): Cover => ({ part: "metal", colour, roughness, metalness: 0.85 });
export const BLACK_METAL: Cover = { part: "metal", colour: "#222324", roughness: 0.55, metalness: 0.3 };
export const BRASS = metal("#c79a52", 0.3);
export const CHROME = metal("#d4d6d8", 0.18);
export const STEEL = metal("#aeb2b5", 0.35);
export const BRONZE = metal("#6b4f35", 0.4);
export const MARBLE: Cover = { part: "stone", colour: "#efece7", texture: "marble_01", size: 1.1, roughness: 0.2 };
/** Marble in big pieces, for a surround or a top. */
export const MARBLE_SLAB: Cover = { ...MARBLE, size: 8 };
export const GREEN_MARBLE: Cover = { part: "stone", colour: "#3f5a4c", texture: "marble_01", size: 1.1, roughness: 0.2 };
export const TERRAZZO: Cover = { part: "stone", colour: "#e4ddd2", texture: "terrazzo_tiles", size: 1, roughness: 0.35 };
export const plaster = (colour: string): Cover => ({ part: "stone", colour, roughness: 0.92 });
export const ceramic = (colour: string, roughness = 0.35): Cover => ({ part: "ceramic", colour, roughness });
export const body = (colour: string, roughness = 0.3): Cover => ({ part: "body", colour, roughness });
export const dark = (colour = "#1b1c1e", roughness = 0.4): Cover => ({ part: "dark", colour, roughness });
export const SCREEN: Cover = { part: "dark", colour: "#101214", roughness: 0.12 };
export const MIRROR: Cover = { part: "glass", colour: "#c6d0d2", roughness: 0.06, metalness: 0.1 };
export const GLASS: Cover = { part: "glass", colour: "#dbe6e6", roughness: 0.08, opacity: 0.35 };
export const GLOW: Cover = { part: "glow", colour: "#fff0d8", roughness: 0.8 };
export const glow = (colour: string): Cover => ({ part: "glow", colour, roughness: 0.9 });
export const LEAF: Cover = { part: "leaf", colour: "#4d6b41", roughness: 0.6 };
export const leaf = (colour: string): Cover => ({ part: "leaf", colour, roughness: 0.6 });
export const SOIL = dark("#3a2c22", 1);
export const print = (name: string): Cover => ({ part: "linen", colour: "#ffffff", texture: `art:${name}`, roughness: 0.85 });
export const JUTE = cloth("hessian_230", 0.27)("#c3a472");
