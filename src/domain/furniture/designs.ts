import type { Furniture, FurnitureKind, RoomInteriorStyle } from "../plan/types";
import { FURNITURE_CATALOG, keepsOwnSize, mountOf } from "./catalog";

/**
 * The designs each kind of furniture comes in. A piece without a design of
 * its own is shown as the one that goes with its room's style, so changing
 * the style changes the furniture; picking a design keeps that one whatever
 * the style. How each is made is in scripts/assets/library/pieces.ts, and
 * the finished models are listed in rendering/assets/furnitureAssets.json.
 */

export interface FurnitureDesign {
  id: string;
  kind: FurnitureKind;
  label: string;
  /** The styles it suits; the first design listed for a kind and style is that style's usual one. */
  styles: readonly RoomInteriorStyle[];
  /** Its real size, m: width, depth, height. */
  size: readonly [number, number, number];
}

const S = { mo: "modern", sc: "scandinavian", wm: "warm_minimal", in: "industrial", fa: "farmhouse", co: "coastal", cy: "cosy", mi: "mid_century", tr: "traditional" } as const satisfies Record<string, RoomInteriorStyle>;

type Row = [id: string, label: string, styles: string, width: number, depth: number, height: number];

const LIST: Partial<Record<FurnitureKind, Row[]>> = {
  sofa_3: [
    ["sofa-3-original", "Soft oak-legged sofa", "wm", 2.1, 0.9, 0.85],
    ["sofa-3-modular", "Low modular sofa", "mo", 2.2, 0.95, 0.74],
    ["sofa-3-slim", "Slim-arm sofa on oak legs", "sc", 2.05, 0.86, 0.82],
    ["sofa-3-leather", "Tan leather sofa", "in mi", 2.1, 0.9, 0.8],
    ["sofa-3-slipcover", "Loose-cover sofa", "co fa", 2.15, 0.95, 0.86],
    ["sofa-3-boucle", "Boucle sofa with cushions", "cy wm", 2.2, 1, 0.8],
    ["sofa-3-retro", "Buttoned retro sofa", "mi", 2.05, 0.84, 0.82],
    ["sofa-3-velvet", "Green velvet sofa", "tr mo", 2.15, 0.92, 0.84],
    ["sofa-3-carved", "Carved rolled-arm sofa", "tr", 2.73, 0.93, 1.12],
    ["sofa-3-painted", "Painted wooden settle", "fa sc", 2.45, 0.79, 1.28],
  ],
  sofa_2: [
    ["sofa-2-original", "Soft oak-legged two-seater", "wm", 1.6, 0.9, 0.85],
    ["sofa-2-modular", "Low modular two-seater", "mo", 1.65, 0.95, 0.74],
    ["sofa-2-slim", "Slim-arm two-seater", "sc", 1.55, 0.86, 0.82],
    ["sofa-2-chesterfield", "Black leather chesterfield", "in tr", 1.81, 0.82, 0.71],
    ["sofa-2-slipcover", "Loose-cover two-seater", "co fa", 1.65, 0.95, 0.86],
    ["sofa-2-boucle", "Boucle loveseat", "cy wm", 1.6, 1, 0.8],
    ["sofa-2-retro", "Buttoned retro two-seater", "mi", 1.5, 0.84, 0.82],
    ["sofa-2-french", "French carved sofa", "tr", 1.57, 0.66, 0.8],
  ],
  armchair: [
    ["armchair-original", "Soft oak-legged armchair", "wm", 0.85, 0.85, 0.9],
    ["armchair-block", "Block armchair", "mo", 0.86, 0.88, 0.74],
    ["armchair-oak-frame", "Oak-frame easy chair", "sc", 0.74, 0.82, 0.86],
    ["armchair-black-leather", "Black leather easy chair", "in mi", 0.82, 0.99, 1.02],
    ["armchair-slipcover", "Loose-cover armchair", "fa co", 0.92, 0.9, 0.86],
    ["armchair-rattan", "Rattan easy chair", "co", 0.78, 0.8, 0.85],
    ["armchair-tub", "Boucle tub chair", "cy mo", 0.82, 0.8, 0.76],
    ["armchair-lounge", "Swivel lounge chair", "mi", 1.01, 1.19, 1.17],
    ["armchair-velvet-tub", "Rust velvet tub chair", "cy mi", 0.8, 0.78, 0.76],
    ["armchair-french", "French carved armchair", "tr", 0.85, 0.77, 1.07],
    ["armchair-green", "Green upholstered chair", "tr", 0.67, 0.66, 1.06],
    ["armchair-rocking", "Wooden rocking chair", "fa", 0.71, 0.83, 0.99],
  ],
  daybed: [
    ["daybed-linen", "Linen daybed", "sc wm co mo cy", 1.95, 0.85, 0.72],
    ["daybed-quilted", "Quilted vintage daybed", "fa cy", 1.98, 0.86, 1.13],
    ["daybed-carved", "Carved wooden daybed", "tr", 2.29, 0.97, 0.86],
  ],
  ottoman: [
    ["ottoman-round-boucle", "Round boucle pouffe", "cy wm sc", 0.6, 0.6, 0.42],
    ["ottoman-linen", "Linen footstool", "mo fa co", 0.75, 0.55, 0.42],
    ["ottoman-leather", "Leather footstool", "in tr", 0.88, 0.62, 0.62],
    ["ottoman-knit", "Knitted pouffe", "cy sc", 0.55, 0.55, 0.38],
    ["ottoman-corduroy", "Corduroy footstool", "mi", 0.7, 0.55, 0.42],
  ],
  coffee_table: [
    ["coffee-table-original", "Oak coffee table", "wm", 1.1, 0.6, 0.42],
    ["coffee-table-marble", "Marble slab coffee table", "mo", 1.2, 0.65, 0.36],
    ["coffee-table-oval", "Oval pale oak coffee table", "sc", 1.15, 0.65, 0.42],
    ["coffee-table-steel", "Steel and timber coffee table", "in", 1.15, 0.6, 0.42],
    ["coffee-table-farmhouse", "Farmhouse coffee table", "fa", 1.2, 0.65, 0.45],
    ["coffee-table-whitewash", "Whitewashed coffee table with shelf", "co", 1.15, 0.65, 0.42],
    ["coffee-table-pebble", "Pebble coffee table", "cy", 1.1, 0.7, 0.38],
    ["coffee-table-inlaid", "Inlaid mid-century coffee table", "mi", 1.2, 0.6, 0.39],
    ["coffee-table-classic", "Turned-leg coffee table", "tr", 1.15, 0.65, 0.46],
    ["coffee-table-round-marble", "Round marble coffee table", "mo", 1.3, 1.3, 0.49],
    ["coffee-table-geometric", "Cut-out black coffee table", "mo", 1.2, 1.2, 0.37],
    ["coffee-table-cube", "Steel frame cube table", "in", 0.78, 0.76, 0.64],
    ["coffee-table-tea", "Low tea table", "tr", 0.84, 0.84, 0.5],
    ["coffee-table-lacquer", "Black lacquered carved coffee table", "tr", 1.54, 0.97, 0.52],
    ["coffee-table-trunk", "Old travelling trunk", "in co", 0.96, 0.52, 0.62],
  ],
  side_table: [
    ["side-table-drum", "Fluted drum side table", "mo wm", 0.42, 0.42, 0.5],
    ["side-table-mushroom", "Round pedestal side table", "cy sc", 0.45, 0.45, 0.5],
    ["side-table-oak", "Oak side table with shelves", "sc", 0.55, 0.45, 0.55],
    ["side-table-hairpin", "Hairpin side table", "in", 0.45, 0.45, 0.52],
    ["side-table-painted", "Painted stool table", "fa co", 0.38, 0.41, 0.58],
    ["side-table-walnut", "Walnut side table", "mi", 0.5, 0.5, 0.52],
    ["side-table-tall", "Tall mahogany stand", "tr", 0.38, 0.38, 0.76],
    ["side-table-brass", "Marble and brass side table", "mo tr", 0.45, 0.45, 0.55],
  ],
  console_table: [
    ["console-slab", "Black slab console", "mo", 1.3, 0.35, 0.78],
    ["console-oak", "Slim oak console", "sc wm cy", 1.2, 0.35, 0.78],
    ["console-steel", "Steel and timber console", "in", 1.3, 0.36, 0.8],
    ["console-farmhouse", "Painted console with shelf", "fa co", 1.3, 0.38, 0.8],
    ["console-altar", "Long carved console", "tr", 1.72, 0.34, 0.66],
    ["console-carved", "Carved baroque console", "tr", 1.54, 0.59, 0.95],
    ["console-walnut", "Walnut bench console", "mi", 0.92, 0.44, 0.53],
  ],
  tv_unit: [
    ["tv-unit-original", "Oak TV unit", "wm", 1.6, 0.45, 0.5],
    ["tv-unit-gloss", "Low black TV unit", "mo", 1.8, 0.42, 0.42],
    ["tv-unit-pale", "Pale oak TV unit on legs", "sc", 1.6, 0.42, 0.5],
    ["tv-unit-steel", "Steel and timber TV unit", "in", 1.6, 0.42, 0.52],
    ["tv-unit-shaker", "Painted panelled TV unit", "fa", 1.6, 0.45, 0.55],
    ["tv-unit-cane", "Cane-front TV unit", "co", 1.6, 0.42, 0.52],
    ["tv-unit-reeded", "Reeded oak TV unit", "cy", 1.7, 0.42, 0.48],
    ["tv-unit-slatted", "Slatted walnut TV unit", "mi", 1.7, 0.42, 0.5],
    ["tv-unit-classic", "Dark panelled TV unit", "tr", 1.6, 0.46, 0.58],
  ],
  bookcase: [
    ["bookcase-original", "Oak bookcase", "wm", 0.9, 0.35, 1.9],
    ["bookcase-black", "Slim black bookcase", "mo", 0.95, 0.32, 1.95],
    ["bookcase-cubes", "Pale oak cube shelves", "sc", 1.12, 0.35, 1.5],
    ["bookcase-steel", "Steel and oak shelves", "in", 1.1, 0.5, 2.14],
    ["bookcase-painted", "Painted bookcase", "fa", 0.95, 0.34, 1.95],
    ["bookcase-driftwood", "Weathered bookcase", "co", 0.9, 0.3, 1.8],
    ["bookcase-arched", "Arched oak bookcase", "cy", 0.9, 0.34, 2],
    ["bookcase-drawers", "Shelves with oak drawers", "mi", 1.14, 0.49, 1.88],
    ["bookcase-classic", "Dark wood bookcase", "tr", 0.95, 0.36, 2.05],
    ["bookcase-studio", "Wide studio shelving", "in", 2.35, 0.72, 2.31],
  ],
  cabinet: [
    ["cabinet-glass-black", "Black glazed cabinet", "mo in", 1, 0.42, 1.95],
    ["cabinet-glass-oak", "Oak glazed cabinet", "sc wm cy", 1, 0.42, 1.9],
    ["cabinet-dresser-blue", "Blue painted dresser", "fa co", 1, 0.73, 2.57],
    ["cabinet-dresser-classic", "Arched china cabinet", "tr", 2.01, 0.67, 2.24],
    ["cabinet-armoire", "Carved armoire", "tr", 1.72, 1.13, 2.36],
    ["cabinet-lacquer", "Slim lattice cabinet", "tr mi", 1.26, 0.55, 2.87],
    ["cabinet-worn", "White painted cupboard", "fa co", 1.19, 0.62, 1.18],
    ["cabinet-walnut", "Walnut drinks cabinet", "mi", 1, 0.42, 1.45],
  ],
  piano: [
    ["piano-black", "Black upright piano", "mo in tr", 1.5, 0.6, 1.2],
    ["piano-walnut", "Walnut upright piano", "mi cy tr fa", 1.48, 0.58, 1.12],
  ],
  dining_set_4: [
    ["dining-4-original", "Oak table with four chairs", "wm", 1.4, 1.7, 0.75],
    ["dining-4-modern", "Black table with four shell chairs", "mo", 1.4, 1.7, 0.75],
    ["dining-4-wishbone", "Pale oak table with wishbone chairs", "sc", 1.4, 1.7, 0.75],
    ["dining-4-steel", "Timber and steel table with metal chairs", "in", 1.4, 1.7, 0.75],
    ["dining-4-farmhouse", "Farmhouse table with painted chairs", "fa", 1.4, 1.7, 0.75],
    ["dining-4-cane", "Whitewashed table with cane chairs", "co", 1.4, 1.7, 0.75],
    ["dining-4-boucle", "Oval oak table with curved chairs", "cy", 1.4, 1.7, 0.75],
    ["dining-4-walnut", "Walnut table with padded chairs", "mi", 1.4, 1.7, 0.75],
    ["dining-4-classic", "Dark table with buttoned chairs", "tr", 1.4, 1.7, 0.75],
  ],
  dining_set_6: [
    ["dining-6-original", "Oak table with six chairs", "wm", 1.9, 1.8, 0.75],
    ["dining-6-modern", "Black table with six shell chairs", "mo", 1.9, 1.8, 0.75],
    ["dining-6-wishbone", "Pale oak table with six wishbone chairs", "sc", 1.9, 1.8, 0.75],
    ["dining-6-steel", "Timber and steel table with six metal chairs", "in", 1.9, 1.8, 0.75],
    ["dining-6-farmhouse", "Farmhouse table with six painted chairs", "fa", 1.9, 1.8, 0.75],
    ["dining-6-cane", "Whitewashed table with six cane chairs", "co", 1.9, 1.8, 0.75],
    ["dining-6-boucle", "Oval oak table with six curved chairs", "cy", 1.9, 1.8, 0.75],
    ["dining-6-walnut", "Walnut table with six padded chairs", "mi", 1.9, 1.8, 0.75],
    ["dining-6-classic", "Dark table with six buttoned chairs", "tr", 1.9, 1.8, 0.75],
  ],
  dining_set_8: [
    ["dining-8-marble", "Marble table with eight chairs", "mo", 2.6, 1.9, 0.75],
    ["dining-8-oak", "Long oak table with eight chairs", "wm sc cy co", 2.6, 1.9, 0.75],
    ["dining-8-farmhouse", "Long farmhouse table for eight", "fa in", 2.6, 1.9, 0.75],
    ["dining-8-classic", "Long dark table with buttoned chairs", "tr mi", 2.6, 1.9, 0.75],
  ],
  dining_set_round: [
    ["dining-round-white", "White pedestal table with four chairs", "mo", 1.85, 1.85, 0.75],
    ["dining-round-oak", "Round oak table with four chairs", "sc wm cy", 1.85, 1.85, 0.75],
    ["dining-round-rattan", "Round table with cane chairs", "co fa", 1.85, 1.85, 0.75],
    ["dining-round-walnut", "Round walnut table with four chairs", "mi in", 1.85, 1.85, 0.75],
    ["dining-round-classic", "Pedestal table with buttoned chairs", "tr", 1.9, 1.9, 0.75],
  ],
  dining_table: [
    ["dining-table-oak", "Oak dining table", "wm sc cy", 1.8, 0.9, 0.75],
    ["dining-table-marble", "Marble dining table", "mo", 2, 1, 0.75],
    ["dining-table-refectory", "Rustic refectory table", "fa in tr", 2, 0.9, 0.76],
    ["dining-table-blue", "Blue trestle table", "co fa", 2.41, 1.14, 0.96],
    ["dining-table-pedestal", "Round pedestal table", "tr", 1.4, 1.4, 1.01],
    ["dining-table-teak", "Splayed-leg table", "mi", 1.35, 0.8, 0.74],
  ],
  dining_chair: [
    ["chair-shell-black", "Black shell chair", "mo", 0.47, 0.5, 0.82],
    ["chair-wishbone", "Wishbone chair", "sc wm", 0.5, 0.52, 0.8],
    ["chair-metal", "Metal café chair", "in", 0.45, 0.5, 0.84],
    ["chair-painted-white", "White painted chair", "fa", 0.43, 0.54, 0.96],
    ["chair-painted-blue", "Blue ladder-back chair", "co fa", 0.5, 0.52, 0.98],
    ["chair-cane", "Cane-back chair", "co", 0.47, 0.5, 0.86],
    ["chair-boucle", "Curved boucle chair", "cy", 0.5, 0.52, 0.8],
    ["chair-padded-walnut", "Padded walnut chair", "mi", 0.47, 0.5, 0.84],
    ["chair-buttoned", "Buttoned leather chair", "tr", 0.43, 0.58, 0.97],
    ["chair-shell-white", "White shell chair", "mo sc", 0.47, 0.5, 0.82],
    ["chair-gothic", "Tall carved chair", "tr", 0.58, 0.6, 1.03],
  ],
  bar_stool: [
    ["bar-stool-black", "Black bar stool with back", "mo", 0.45, 0.46, 0.9],
    ["bar-stool-oak", "Oak and boucle bar stool", "sc wm cy", 0.44, 0.44, 0.66],
    ["bar-stool-factory", "Leather-topped factory stool", "in", 0.35, 0.35, 0.88],
    ["bar-stool-green", "Green metal bar chair", "in fa", 0.46, 0.47, 1.02],
    ["bar-stool-wood", "Round wooden bar chair", "tr", 0.48, 0.49, 0.75],
    ["bar-stool-cane", "Cane-topped bar stool", "co", 0.44, 0.44, 0.68],
    ["bar-stool-velvet", "Velvet and brass bar stool", "mi mo", 0.45, 0.46, 0.9],
  ],
  bench: [
    ["bench-oak", "Oak bench", "sc wm", 1.2, 0.35, 0.45],
    ["bench-boucle", "Boucle bench", "cy mo", 1.2, 0.42, 0.46],
    ["bench-leather", "Leather and steel bench", "in mi", 1.2, 0.42, 0.45],
    ["bench-settle", "Red painted settle", "fa tr", 1.16, 0.5, 0.89],
    ["bench-hall", "Whitewashed bench", "co", 1.2, 0.36, 0.46],
  ],
  sideboard: [
    ["sideboard-original", "Oak sideboard", "wm", 1.6, 0.45, 0.8],
    ["sideboard-reeded-black", "Black reeded sideboard", "mo", 1.7, 0.45, 0.76],
    ["sideboard-pale", "Pale oak sideboard on legs", "sc", 1.6, 0.43, 0.78],
    ["sideboard-steel", "Timber and steel sideboard", "in", 1.6, 0.45, 0.82],
    ["sideboard-shaker", "Painted panelled sideboard", "fa", 1.6, 0.46, 0.86],
    ["sideboard-cane", "Cane-front sideboard", "co", 1.6, 0.43, 0.8],
    ["sideboard-arch", "Reeded oak sideboard", "cy", 1.6, 0.45, 0.78],
    ["sideboard-walnut", "Walnut sideboard with slatted doors", "mi", 2.44, 0.52, 0.68],
    ["sideboard-walnut-compact", "Compact walnut sideboard", "mi", 1.6, 0.44, 0.76],
    ["sideboard-classic", "Dark panelled sideboard", "tr", 1.6, 0.48, 0.9],
    ["sideboard-reclaimed", "Reclaimed timber sideboard", "in", 1.33, 0.56, 0.83],
  ],
  cooker: [
    ["cooker-white", "White electric cooker", "", 0.5, 0.65, 0.86],
    ["cooker-range", "Black range cooker", "mo in tr", 1, 0.62, 0.92],
    ["cooker-range-cream", "Cream range cooker", "fa co cy", 1, 0.62, 0.92],
  ],
  fridge: [
    ["fridge-original", "White fridge freezer", "", 0.7, 0.65, 1.85],
    ["fridge-retro-cream", "Cream retro fridge", "fa co cy", 0.65, 0.68, 1.75],
    ["fridge-retro-mint", "Mint retro fridge", "mi", 0.65, 0.68, 1.75],
    ["fridge-black", "Black double-door fridge", "mo in", 0.9, 0.7, 1.85],
  ],
  bed_double: [
    ["bed-double-original", "Oak and linen double bed", "wm", 1.45, 2.05, 0.5],
    ["bed-double-platform", "Low upholstered bed", "mo", 1.45, 2.05, 0.5],
    ["bed-double-slatted", "Slatted pale oak bed", "sc", 1.45, 2.05, 0.5],
    ["bed-double-iron", "Black iron bed", "in", 1.45, 2.05, 0.5],
    ["bed-double-panelled", "White panelled bed", "fa", 1.45, 2.05, 0.5],
    ["bed-double-cane", "Cane-headboard bed", "co", 1.45, 2.05, 0.5],
    ["bed-double-winged", "Winged boucle bed with throws", "cy", 1.45, 2.05, 0.5],
    ["bed-double-walnut", "Walnut panel bed", "mi", 1.45, 2.05, 0.5],
    ["bed-double-tufted", "Buttoned velvet bed", "tr", 1.45, 2.05, 0.5],
    ["bed-double-gothic", "Carved four-post bed", "tr", 1.45, 2.05, 0.5],
    ["bed-double-arch", "Arched linen bed", "cy wm", 1.45, 2.05, 0.5],
  ],
  bed_single: [
    ["bed-single-original", "Oak and linen single bed", "wm", 0.95, 2, 0.5],
    ["bed-single-platform", "Low upholstered single", "mo", 0.95, 2, 0.5],
    ["bed-single-slatted", "Slatted pale oak single", "sc", 0.95, 2, 0.5],
    ["bed-single-iron", "Black iron single", "in", 0.95, 2, 0.5],
    ["bed-single-panelled", "White panelled single", "fa", 0.95, 2, 0.5],
    ["bed-single-cane", "Cane-headboard single", "co", 0.95, 2, 0.5],
    ["bed-single-arch", "Arched single with throws", "cy", 0.95, 2, 0.5],
    ["bed-single-walnut", "Walnut panel single", "mi", 0.95, 2, 0.5],
    ["bed-single-tufted", "Buttoned velvet single", "tr", 0.95, 2, 0.5],
  ],
  bunk_bed: [
    ["bunk-white", "White bunk bed", "mo fa co", 1.02, 2.06, 1.65],
    ["bunk-oak", "Oak bunk bed", "", 1.02, 2.06, 1.65],
  ],
  cot: [
    ["cot-oak", "Oak cot", "", 0.72, 1.3, 0.92],
    ["cot-white", "White cot", "mo fa co", 0.72, 1.3, 0.92],
  ],
  bedside_table: [
    ["bedside-original", "Oak bedside table", "wm", 0.45, 0.4, 0.55],
    ["bedside-black", "Black bedside drawer", "mo", 0.45, 0.4, 0.46],
    ["bedside-pale", "Pale oak bedside table", "sc", 0.45, 0.4, 0.55],
    ["bedside-steel", "Steel and timber bedside", "in", 0.45, 0.4, 0.55],
    ["bedside-painted", "Blue painted bedside", "fa", 0.5, 0.51, 0.62],
    ["bedside-cane", "Cane-front bedside", "co", 0.45, 0.4, 0.55],
    ["bedside-reeded", "Reeded oak bedside", "cy", 0.45, 0.4, 0.52],
    ["bedside-walnut", "Walnut bedside table", "mi", 0.45, 0.4, 0.55],
    ["bedside-classic", "Carved open bedside", "tr", 0.57, 0.42, 0.7],
  ],
  wardrobe: [
    ["wardrobe-reeded", "Reeded oak wardrobe", "wm cy", 1.2, 0.6, 2.1],
    ["wardrobe-white", "Handleless white wardrobe", "mo", 1.2, 0.6, 2.15],
    ["wardrobe-black", "Black oak wardrobe", "mo in", 1.2, 0.6, 2.1],
    ["wardrobe-pale", "Pale oak wardrobe on legs", "sc", 1.2, 0.58, 2],
    ["wardrobe-steel", "Rustic wood and steel wardrobe", "in", 1.2, 0.6, 2.05],
    ["wardrobe-painted", "Painted panelled wardrobe", "fa", 1.2, 0.6, 2.1],
    ["wardrobe-sage", "Sage panelled wardrobe", "fa cy", 1.2, 0.6, 2.1],
    ["wardrobe-cane", "Whitewashed cane wardrobe", "co", 1.2, 0.58, 2.05],
    ["wardrobe-soft", "Cream three-door wardrobe", "cy", 1.2, 0.6, 2.1],
    ["wardrobe-walnut", "Slatted walnut wardrobe", "mi", 1.2, 0.6, 1.95],
    ["wardrobe-classic", "Dark wood wardrobe with a cornice", "tr", 1.25, 0.62, 2.15],
  ],
  chest_of_drawers: [
    ["chest-original", "Oak chest of drawers", "wm", 0.9, 0.45, 0.85],
    ["chest-black", "Black chest of drawers", "mo", 1, 0.45, 0.82],
    ["chest-pale", "Pale oak chest on legs", "sc", 0.9, 0.45, 0.86],
    ["chest-steel", "Steel and timber chest", "in", 0.9, 0.45, 0.86],
    ["chest-painted", "Painted chest with cup handles", "fa", 0.95, 0.46, 0.9],
    ["chest-whitewash", "Whitewashed chest", "co", 0.9, 0.45, 0.86],
    ["chest-reeded", "Reeded oak chest", "cy", 0.95, 0.45, 0.84],
    ["chest-walnut", "Walnut chest on tapered legs", "mi", 0.9, 0.45, 0.88],
    ["chest-carved", "Carved chest of drawers", "tr", 1.2, 0.58, 1.21],
    ["chest-apothecary", "Library drawer chest", "tr in", 1.18, 0.47, 0.64],
  ],
  dressing_table: [
    ["dressing-white", "White dressing table with round mirror", "mo co", 1.1, 0.45, 1.4],
    ["dressing-oak", "Oak dressing table with arched mirror", "sc wm cy", 1.1, 0.45, 1.45],
    ["dressing-classic", "Turned-leg dressing table", "tr fa", 1.1, 0.46, 1.45],
    ["dressing-walnut", "Walnut dressing table", "mi in", 1.1, 0.45, 1.4],
  ],
  desk: [
    ["desk-original", "Oak desk and chair", "wm", 1.2, 1.1, 0.75],
    ["desk-white", "White desk and shell chair", "mo", 1.3, 1.1, 0.75],
    ["desk-pale", "Pale oak desk and chair", "sc cy", 1.2, 1.1, 0.75],
    ["desk-steel", "Timber and steel desk", "in", 1.4, 1.1, 0.75],
    ["desk-farmhouse", "Painted desk and chair", "fa co", 1.2, 1.1, 0.75],
    ["desk-walnut", "Walnut desk and padded chair", "mi", 1.3, 1.1, 0.75],
    ["desk-pedestal", "Dark pedestal desk and chair", "tr", 1.4, 1.15, 0.76],
  ],
  basin: [
    ["basin-original", "Oak vanity basin", "wm", 0.6, 0.45, 0.85],
    ["basin-black", "Black reeded vanity", "mo in", 0.7, 0.46, 0.86],
    ["basin-painted", "Painted vanity with marble top", "fa tr co", 0.7, 0.48, 0.86],
    ["basin-pale", "Pale oak vanity with bowl", "sc cy mi", 0.7, 0.46, 0.9],
    ["basin-pedestal", "Basin on a pedestal", "", 0.58, 0.46, 0.86],
    ["basin-wall", "White basin on the wall", "", 0.55, 0.42, 0.86],
    ["basin-concrete", "Concrete basin on the wall", "", 0.7, 0.42, 0.86],
    ["basin-walnut", "Walnut vanity with square bowl", "mi mo", 0.75, 0.47, 0.92],
    ["basin-sage", "Sage vanity with marble top", "cy fa co", 0.7, 0.48, 0.86],
  ],
  double_basin: [
    ["double-basin-oak", "Oak vanity, two bowls", "wm sc", 1.4, 0.5, 0.92],
    ["double-basin-black", "Black reeded vanity, two basins", "mo in", 1.4, 0.5, 0.86],
    ["double-basin-painted", "Painted vanity, two basins", "fa tr co", 1.4, 0.52, 0.86],
    ["double-basin-walnut", "Walnut vanity, two bowls", "mi", 1.4, 0.5, 0.92],
    ["double-basin-green", "Green vanity with marble top", "cy tr", 1.4, 0.5, 0.86],
  ],
  bath: [
    ["bath-white", "White built-in bath", "wm", 1.7, 0.75, 0.56],
    ["bath-framed", "Bath with painted panels", "tr fa", 1.7, 0.75, 0.58],
    ["bath-boards", "Bath boarded in white", "co fa", 1.7, 0.75, 0.57],
    ["bath-oak", "Bath boarded in oak", "sc cy", 1.7, 0.75, 0.56],
    ["bath-marble", "Bath in a marble surround", "mo tr", 1.7, 0.78, 0.56],
    ["bath-concrete", "Bath in a concrete surround", "in", 1.7, 0.78, 0.56],
    ["bath-walnut", "Bath boarded in walnut", "mi", 1.7, 0.75, 0.56],
    ["bath-screen", "Bath with a shower and screen", "mo sc wm", 1.7, 0.75, 2.02],
  ],
  freestanding_bath: [
    ["tub-oval", "White oval tub", "mo wm", 1.7, 0.85, 0.58],
    ["tub-slipper", "Slipper bath", "co cy", 1.7, 0.82, 0.72],
    ["tub-claw", "Roll-top bath on feet", "tr fa", 1.7, 0.85, 0.68],
    ["tub-square", "Squared white tub", "sc mo", 1.7, 0.85, 0.56],
    ["tub-black", "Black and white tub", "in", 1.7, 0.85, 0.58],
    ["tub-green", "Green roll-top bath", "cy tr", 1.7, 0.85, 0.68],
    ["tub-stone", "Stone tub", "wm", 1.7, 0.88, 0.56],
    ["tub-copper", "Copper tub", "mi in", 1.68, 0.84, 0.66],
  ],
  shower: [
    ["shower-clear", "Clear glass shower", "wm sc co", 0.9, 0.9, 2],
    ["shower-grid", "Black grid shower", "in mo", 0.9, 0.9, 2],
    ["shower-fluted", "Fluted glass shower", "cy mi", 0.9, 0.9, 2],
    ["shower-open", "Walk-in shower", "wm mo", 1.3, 0.9, 2],
    ["shower-framed", "Framed shower on a marble tray", "tr fa", 0.9, 0.9, 2],
  ],
  toilet: [
    ["toilet-original", "White toilet", "wm", 0.4, 0.7, 0.8],
    ["toilet-wall", "Wall-hung toilet", "mo sc", 0.42, 0.68, 1],
    ["toilet-close", "Toilet with a cistern", "tr fa co cy", 0.4, 0.68, 0.8],
    ["toilet-high", "High-level cistern toilet", "", 0.48, 0.7, 2],
    ["toilet-black", "Wall-hung toilet, dark panel", "in", 0.42, 0.68, 1],
    ["toilet-walnut", "Toilet with a walnut panel", "mi", 0.42, 0.68, 1],
  ],
  towel_rail: [
    ["towels-ladder", "Heated towel ladder", "sc co", 0.5, 0.09, 1.1],
    ["towels-black", "Flat towel ladder", "mo in", 0.5, 0.09, 1.1],
    ["towels-bar", "Towel bar", "wm cy mi tr", 0.65, 0.1, 0.6],
    ["towels-pegs", "Peg rail with towels", "fa", 0.7, 0.083, 0.68],
  ],
  bathroom_cabinet: [
    ["bathcab-mirror", "Mirror cabinet", "mo", 0.7, 0.14, 0.7],
    ["bathcab-oak", "Oak mirror cabinet with a shelf", "sc wm cy", 0.6, 0.15, 0.75],
    ["bathcab-black", "Black framed cabinet", "in", 0.5, 0.13, 0.75],
    ["bathcab-painted", "Painted mirror cabinet", "fa co tr", 0.6, 0.15, 0.75],
    ["bathcab-walnut", "Walnut mirror cabinet", "mi", 0.6, 0.14, 0.7],
  ],
  washing_machine: [
    ["washer-plain", "White washing machine", "wm sc co fa tr", 0.6, 0.6, 0.85],
    ["washer-graphite", "Graphite washing machine", "mo in", 0.6, 0.6, 0.85],
    ["washer-dryer", "Tumble dryer", "cy", 0.6, 0.6, 0.85],
    ["washer-stack", "Washer and dryer, stacked", "mi", 0.6, 0.62, 1.7],
  ],
  kitchenware: [
    ["kettle-steel", "Steel kettle", "sc wm co", 0.22, 0.16, 0.24],
    ["kettle-black", "Black pouring kettle", "mo in", 0.33, 0.2, 0.21],
    ["kettle-cream", "Cream stove kettle", "fa tr", 0.24, 0.2, 0.25],
    ["kettle-green", "Green stove kettle", "cy mi", 0.24, 0.2, 0.25],
    ["toaster-steel", "Steel toaster", "mo in", 0.3, 0.18, 0.19],
    ["toaster-cream", "Cream toaster", "fa cy wm", 0.3, 0.19, 0.2],
    ["toaster-blue", "Pale blue toaster", "co mi sc", 0.3, 0.19, 0.2],
    ["boards-oak", "Oak chopping boards", "sc wm co cy", 0.39, 0.1, 0.37],
    ["boards-walnut", "Walnut and marble boards", "mo mi tr", 0.39, 0.1, 0.37],
    ["boards-worn", "Worn chopping board", "in fa", 0.45, 0.25, 0.04],
    ["utensils-white", "Pot of wooden spoons", "fa co sc", 0.14, 0.12, 0.33],
    ["utensils-black", "Black utensil pot", "mo in mi", 0.14, 0.12, 0.33],
    ["utensils-terracotta", "Terracotta utensil pot", "wm cy tr", 0.14, 0.12, 0.33],
    ["fruit-apples", "Bowl of apples", "fa tr cy", 0.3, 0.3, 0.17],
    ["fruit-lemons", "Bowl of lemons", "co mo sc", 0.3, 0.3, 0.17],
    ["fruit-oranges", "Bowl of oranges", "wm mi in", 0.3, 0.3, 0.17],
    ["jars-glass", "Glass storage jars", "sc mo wm", 0.34, 0.12, 0.24],
    ["jars-pottery", "Pottery storage jars", "fa cy co tr", 0.36, 0.13, 0.22],
    ["knives-oak", "Knife block", "in mi", 0.14, 0.2, 0.26],
    ["coffee-steel", "Espresso machine", "in mo", 0.3, 0.34, 0.35],
    ["mixer-red", "Red stand mixer", "tr mi", 0.38, 0.24, 0.36],
    ["mixer-cream", "Cream stand mixer", "fa cy", 0.38, 0.24, 0.36],
    ["microwave-black", "Microwave", "mo", 0.46, 0.34, 0.27],
    ["pot-enamel", "Enamel cooking pot", "fa", 0.26, 0.18, 0.18],
    ["kettle-vintage", "Vintage electric kettle", "in", 0.25, 0.18, 0.24],
  ],
  plant: [
    ["plant-original", "Leafy plant in a white pot", "wm", 0.45, 0.45, 1.1],
    ["plant-fig", "Fiddle-leaf fig", "mo", 0.42, 0.43, 1.53],
    ["plant-olive", "Olive tree", "sc tr", 0.52, 0.52, 1.45],
    ["plant-rubber", "Rubber plant", "in", 0.37, 0.38, 1.19],
    ["plant-clay", "Climber in a clay pot", "fa", 0.59, 0.64, 1.35],
    ["plant-palm", "Palm in a basket", "co", 0.8, 0.8, 1.45],
    ["plant-philodendron", "Broad-leaf plant in a clay pot", "cy", 0.7, 0.66, 0.84],
    ["plant-snake", "Snake plant", "mi mo", 0.36, 0.36, 0.9],
  ],
  coat_stand: [
    ["coat-stand-black", "Black coat stand", "mo in", 0.45, 0.45, 1.75],
    ["coat-stand-oak", "Oak coat stand", "", 0.45, 0.45, 1.75],
  ],
  room_divider: [
    ["divider-slatted", "Slatted oak screen", "", 1.5, 0.24, 1.7],
    ["divider-cane", "Cane folding screen", "co cy", 1.5, 0.24, 1.7],
    ["divider-painted", "Painted folding screen", "tr", 1.29, 0.38, 1.6],
  ],
  floor_clock: [["clock-grandfather", "Grandfather clock", "", 0.62, 0.43, 2.2]],
  basket: [
    ["basket-woven", "Lidded woven basket", "co fa tr in mi", 0.35, 0.25, 0.2],
    ["basket-wicker", "Low wicker basket", "fa tr", 0.5, 0.36, 0.17],
    ["basket-jute", "Tall jute basket", "sc wm cy mo", 0.4, 0.4, 0.42],
  ],
  floor_lamp: [
    ["floor-lamp-arc", "Arc lamp with marble foot", "mo", 0.95, 0.32, 1.8],
    ["floor-lamp-tripod", "Tripod lamp", "sc co", 0.52, 0.5, 1.55],
    ["floor-lamp-column", "Linen shade floor lamp", "wm fa", 0.4, 0.4, 1.6],
    ["floor-lamp-reader", "Black reading lamp", "in mo", 0.26, 0.42, 1.5],
    ["floor-lamp-lantern", "Paper column lamp", "cy", 0.35, 0.35, 1.35],
    ["floor-lamp-walnut", "Walnut tripod lamp", "mi", 0.52, 0.5, 1.5],
    ["floor-lamp-brass", "Brass floor lamp", "tr", 0.4, 0.4, 1.65],
  ],
  table_lamp: [
    ["table-lamp-mushroom", "Mushroom lamp", "mo cy", 0.28, 0.28, 0.38],
    ["table-lamp-ceramic", "Ceramic lamp", "wm sc", 0.32, 0.32, 0.5],
    ["table-lamp-pipe", "Pipe lamp", "in", 0.18, 0.26, 0.36],
    ["table-lamp-jar", "Stoneware jar lamp", "fa cy", 0.32, 0.32, 0.52],
    ["table-lamp-blue", "Blue glass lamp", "co", 0.32, 0.32, 0.5],
    ["table-lamp-brass", "Slim brass lamp", "mi", 0.24, 0.24, 0.48],
    ["table-lamp-green", "Green ceramic lamp", "tr", 0.32, 0.32, 0.55],
    ["table-lamp-task", "Black task lamp", "in mo", 0.18, 0.32, 0.48],
  ],
  pendant_light: [
    ["pendant-ring", "Ring light", "mo", 0.8, 0.8, 0.9],
    ["pendant-paper", "Paper lantern", "sc cy", 0.55, 0.55, 0.9],
    ["pendant-linen", "Linen drum shade", "wm", 0.5, 0.5, 0.8],
    ["pendant-factory", "Factory pendant", "in", 0.55, 0.55, 1.36],
    ["pendant-dome", "Enamel dome pendant", "fa", 0.42, 0.42, 0.85],
    ["pendant-basket", "Rattan pendant", "co cy", 0.55, 0.55, 0.95],
    ["pendant-globe", "Smoked globe pendant", "mi mo", 0.43, 0.43, 0.95],
    ["pendant-sputnik", "Sputnik chandelier", "mi", 0.7, 0.7, 0.85],
    ["chandelier-shades", "Chandelier with shades", "tr", 0.75, 0.82, 0.8],
    ["chandelier-candle", "Brass candle chandelier", "tr", 0.78, 0.79, 1.04],
    ["pendant-lantern", "Iron lantern", "fa tr", 0.58, 0.57, 0.88],
    ["pendant-linear", "Linear bar light", "mo in", 1.2, 0.1, 0.8],
    ["pendant-cluster", "Cluster of glass globes", "mo cy", 0.5, 0.5, 1],
  ],
  ceiling_fan: [["ceiling-fan-black", "Black ceiling fan", "", 1.46, 1.46, 0.52]],
  wall_light: [
    ["wall-light-updown", "Black up and down light", "mo in", 0.08, 0.07, 0.24],
    ["wall-light-shade", "Brass light with shade", "fa tr cy wm", 0.17, 0.18, 0.19],
    ["wall-light-globe", "Brass globe light", "mi co sc", 0.14, 0.19, 0.14],
    ["wall-light-industrial", "Caged bulkhead light", "in", 0.27, 0.14, 0.43],
    ["wall-light-swing", "Black swan-neck light", "in fa", 0.15, 0.22, 0.17],
  ],
  rug: [
    ["rug-abstract", "Abstract rug", "mo", 2.4, 1.7, 0.014],
    ["rug-berber", "Berber diamond rug", "sc cy", 2.4, 1.7, 0.014],
    ["rug-wool", "Plain wool rug", "wm", 2.4, 1.7, 0.014],
    ["rug-persian-blue", "Faded blue Persian rug", "in fa", 2.4, 1.7, 0.014],
    ["rug-persian-red", "Red Persian rug", "tr", 2.4, 1.7, 0.014],
    ["rug-stripe", "Blue striped rug", "co", 2.4, 1.7, 0.014],
    ["rug-flatweave", "Striped flatweave", "fa mi", 2.4, 1.7, 0.014],
    ["rug-medallion", "Diamond kilim", "mi tr", 2.4, 1.7, 0.014],
    ["rug-shaggy", "Deep shaggy rug", "cy sc", 2.4, 1.7, 0.03],
    ["rug-check", "Checked rug", "mo cy", 2.4, 1.7, 0.014],
    ["rug-jute-round", "Round jute rug", "co wm fa", 1.8, 1.8, 0.014],
    ["rug-round-boucle", "Round cream rug", "cy mo", 2, 2, 0.03],
  ],
  mirror: [
    ["mirror-round-black", "Round black mirror", "mo in", 0.8, 0.03, 0.8],
    ["mirror-round-oak", "Round oak mirror", "sc wm", 0.75, 0.03, 0.75],
    ["mirror-arch", "Arched brass mirror", "fa cy mo", 0.65, 0.03, 1],
    ["mirror-pebble", "Pebble mirror", "cy co", 0.7, 0.03, 0.9],
    ["mirror-sunburst", "Sunburst mirror", "mi", 0.9, 0.03, 0.9],
    ["mirror-gilt", "Gilt arched mirror", "tr", 0.49, 0.03, 0.74],
    ["mirror-tall", "Tall framed mirror", "", 0.6, 0.03, 1.6],
  ],
  wall_art: [
    ["art-blocks", "Block print", "mo in", 0.8, 0.03, 0.8],
    ["art-lines", "Line drawing", "sc wm mo in cy", 0.6, 0.03, 0.8],
    ["art-shapes", "Warm shapes print", "cy wm mi", 0.9, 0.03, 0.68],
    ["art-map", "Contour map print", "in mo", 0.9, 0.03, 0.68],
    ["art-leaves", "Botanical print", "fa sc wm co cy tr", 0.6, 0.03, 0.8],
    ["art-sea", "Seascape", "co", 1, 0.03, 0.75],
    ["art-sunburst", "Retro sunburst print", "mi", 0.6, 0.03, 0.8],
    ["art-landscape", "Landscape in a gilt frame", "tr", 0.9, 0.03, 0.69],
    ["art-town", "Town scene in a carved frame", "tr", 0.66, 0.09, 0.77],
    ["art-hills", "Misty hills print", "cy sc fa co mi mo", 1, 0.03, 0.75],
    ["art-trio", "Set of three prints", "mo sc cy", 1.62, 0.03, 0.66],
  ],
  wall_shelf: [
    ["shelf-oak", "Oak shelf with books", "", 0.9, 0.22, 0.27],
    ["shelf-black", "Black shelf with plants", "mo in", 0.9, 0.28, 0.3],
    ["shelf-painted", "Red painted wall shelves", "fa tr", 0.51, 0.37, 1.13],
  ],
  wall_clock: [
    ["clock-minimal", "Plain white clock", "", 0.32, 0.04, 0.32],
    ["clock-station", "Black station clock", "in fa tr", 0.4, 0.04, 0.4],
    ["clock-starburst", "Starburst clock", "mi", 0.55, 0.04, 0.55],
  ],
  vase: [
    ["vase-white", "White ceramic vase", "mo sc", 0.2, 0.21, 0.4],
    ["vase-stems", "Vase with dried stems", "wm cy", 0.18, 0.19, 0.63],
    ["vase-milk-churn", "Old milk churn", "fa", 0.2, 0.2, 0.29],
    ["vase-brass", "Brass vase", "in mi", 0.21, 0.21, 0.53],
    ["vase-blue-white", "Blue and white vase", "tr co", 0.26, 0.26, 0.44],
    ["vase-wide", "Wide-necked white vase", "co mo", 0.22, 0.22, 0.31],
  ],
  books: [
    ["books-stack", "Stack of books", "", 0.31, 0.25, 0.12],
    ["books-row", "Row of books", "", 0.42, 0.18, 0.25],
    ["books-leather", "Leather-bound set", "tr", 0.55, 0.16, 0.24],
  ],
  ornament: [
    ["ornament-bowl", "Wooden bowl", "", 0.36, 0.3, 0.14],
    ["ornament-knot", "Stone loop", "mo cy", 0.22, 0.08, 0.26],
    ["ornament-elephant", "Carved wooden elephant", "sc co", 0.17, 0.09, 0.15],
    ["ornament-horse", "Bronze horse head", "in", 0.21, 0.33, 0.42],
    ["ornament-clock", "Mantel clock", "tr mi", 0.48, 0.16, 0.25],
    ["ornament-candle", "Wooden candlestick", "tr fa cy", 0.1, 0.1, 0.22],
    ["ornament-bust", "Marble bust", "tr", 0.27, 0.3, 0.51],
    ["ornament-shell", "Large shell", "co", 0.28, 0.14, 0.1],
    ["ornament-chess", "Chess set", "tr", 0.55, 0.55, 0.11],
    ["ornament-candles", "Three candles on a tray", "cy wm", 0.3, 0.18, 0.18],
    ["ornament-soap", "Soap and lotion on a tray", "sc mo", 0.24, 0.1, 0.18],
    ["ornament-towels", "Folded towels", "wm co", 0.3, 0.2, 0.15],
    ["ornament-lantern", "Wooden lantern", "fa co", 0.21, 0.21, 0.5],
  ],
  tabletop_plant: [
    ["small-plant-trailing", "Trailing plant", "", 0.34, 0.34, 0.22],
    ["small-plant-succulent", "Succulent in a white pot", "mo sc in", 0.17, 0.19, 0.27],
    ["small-plant-snake", "Small snake plant", "mi", 0.18, 0.18, 0.36],
  ],
};

export const FURNITURE_DESIGNS: readonly FurnitureDesign[] = (Object.entries(LIST) as Array<[FurnitureKind, Row[]]>).flatMap(([kind, rows]) =>
  rows.map(([id, label, styles, ...size]) => ({ id, kind, label, styles: styles ? styles.split(" ").map((s) => S[s as keyof typeof S]) : Object.values(S), size })),
);

const byId = new Map(FURNITURE_DESIGNS.map((d) => [d.id, d]));
export const designById = (id: string | undefined): FurnitureDesign | null => (id && byId.get(id)) || null;

/** Kinds with no designs of their own, which take those of one so close that sizing it to fit looks right. */
const TAKES_AFTER: Partial<Record<FurnitureKind, FurnitureKind>> = { bed_king: "bed_double" };
export const designKind = (kind: FurnitureKind): FurnitureKind => TAKES_AFTER[kind] ?? kind;

/** The designs a kind comes in; with a style, the ones that suit it first. */
export function designsFor(kind: FurnitureKind, style?: RoomInteriorStyle): FurnitureDesign[] {
  const all = FURNITURE_DESIGNS.filter((d) => d.kind === designKind(kind));
  return style ? [...all].sort((a, b) => Number(b.styles.includes(style)) - Number(a.styles.includes(style))) : all;
}

const usual = new Map<string, FurnitureDesign | null>();
/** The design a kind has in a style unless another is picked; null for kinds drawn in code. */
export function usualDesign(kind: FurnitureKind, style: RoomInteriorStyle): FurnitureDesign | null {
  const key = `${kind}/${style}`;
  if (!usual.has(key)) {
    // A small thing that's much bigger than its kind usually is has to be asked for.
    const all = designsFor(kind).filter((d) => !keepsOwnSize(kind) || mountOf(kind) === "ceiling" || d.size[0] <= FURNITURE_CATALOG[kind].width * 1.5);
    // One made with this style foremost in mind wins over one that merely suits it.
    usual.set(key, all.find((d) => d.styles[0] === style && d.styles.length < 9) ?? all.find((d) => d.styles.includes(style)) ?? all[0] ?? null);
  }
  return usual.get(key)!;
}

/** The design a piece is shown in. */
export function designOf(item: Pick<Furniture, "kind" | "design">, style: RoomInteriorStyle): FurnitureDesign | null {
  const own = designById(item.design);
  return own && own.kind === designKind(item.kind) ? own : usualDesign(item.kind, style);
}

/**
 * The picture a piece of wall art shows while it follows its room's style: one
 * of those that suit it, and always the same one for the same piece, so that
 * the rooms of a house don't all have the one print.
 */
export function pictureFor(id: string, style: RoomInteriorStyle): FurnitureDesign | null {
  const widest = FURNITURE_CATALOG.wall_art.width * 1.5;
  const suited = designsFor("wall_art").filter((d) => d.styles.includes(style) && d.size[0] <= widest);
  let hash = 2166136261;
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
  hash = Math.imul(hash ^ (hash >>> 15), 2246822507);
  hash = Math.imul(hash ^ (hash >>> 13), 3266489909);
  return suited.length ? suited[((hash ^ (hash >>> 16)) >>> 0) % suited.length] : usualDesign("wall_art", style);
}

/** The size a piece takes in a design. Beds keep their kind's size: a design's headboard is not part of it. */
export function sizeIn(kind: FurnitureKind, design: FurnitureDesign | null): { width: number; depth: number; height: number } {
  const spec = FURNITURE_CATALOG[kind];
  if (!design || designKind(kind) !== kind) return { width: spec.width, depth: spec.depth, height: spec.height };
  const [width, depth, height] = design.size;
  return { width, depth, height };
}

/**
 * The floor or wall a style's usual design of a kind takes up, for placing a
 * piece that goes on following its room's style. Its height is left as the
 * kind's: that says how tall it is for its design, not in metres.
 */
export function footprintIn(kind: FurnitureKind, style: RoomInteriorStyle): { width?: number; depth?: number } {
  if (keepsOwnSize(kind) || kind === "rug") return {};
  const { width, depth } = sizeIn(kind, usualDesign(kind, style));
  return { width, depth };
}
