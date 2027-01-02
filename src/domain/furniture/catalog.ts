import type { FurnitureKind, RoomType } from "../plan/types";

/**
 * The furniture and fittings a plan can hold, with typical sizes. Sizes are
 * conveniences for placing things, not regulatory or product dimensions.
 */

export const FURNITURE_CATEGORIES = ["living", "dining", "kitchen", "bedroom", "bathroom", "utility", "office", "leisure", "lighting", "decor", "other"] as const;
export type FurnitureCategory = (typeof FURNITURE_CATEGORIES)[number];

export const FURNITURE_CATEGORY_LABEL: Record<FurnitureCategory, string> = {
  living: "Living",
  dining: "Dining",
  kitchen: "Kitchen",
  bedroom: "Bedroom",
  bathroom: "Bathroom",
  utility: "Utility & storage",
  office: "Office",
  leisure: "Leisure",
  lighting: "Lighting",
  decor: "Decor",
  other: "Other",
};

/**
 * Where a piece sits: on the floor, flat on it under everything else, hung on
 * a wall, on top of another piece, or from the ceiling. Only "floor" pieces
 * take up room; the rest can share it with them.
 */
export type FurnitureMount = "floor" | "rug" | "wall" | "top" | "ceiling";

export interface FurnitureSpec {
  kind: FurnitureKind;
  label: string;
  category: FurnitureCategory;
  /** Across the front, m. */
  width: number;
  /** Front to back, m. */
  depth: number;
  height: number;
  /** "wall" pieces stand with their back to a wall; "free" ones can stand anywhere. */
  placement: "wall" | "free";
  /** Space kept clear in front of it to use it, m. */
  clearance: number;
  mount: FurnitureMount;
  /** How far the foot of a piece on a wall usually is off the floor, m. */
  elevation?: number;
}

const spec = (
  kind: FurnitureKind,
  label: string,
  category: FurnitureCategory,
  [width, depth, height]: [number, number, number],
  placement: FurnitureSpec["placement"],
  clearance: number,
  mount: FurnitureMount = "floor",
  elevation?: number,
): FurnitureSpec => ({ kind, label, category, width, depth, height, placement, clearance, mount, ...(elevation === undefined ? {} : { elevation }) });

export const FURNITURE_CATALOG: Record<FurnitureKind, FurnitureSpec> = {
  sofa_3: spec("sofa_3", "Three-seat sofa", "living", [2.1, 0.9, 0.85], "wall", 0.35),
  sofa_2: spec("sofa_2", "Two-seat sofa", "living", [1.6, 0.9, 0.85], "wall", 0.35),
  armchair: spec("armchair", "Armchair", "living", [0.85, 0.85, 0.9], "free", 0.3),
  coffee_table: spec("coffee_table", "Coffee table", "living", [1.1, 0.6, 0.42], "free", 0.3),
  tv_unit: spec("tv_unit", "TV unit", "living", [1.6, 0.45, 0.5], "wall", 0.6),
  bookcase: spec("bookcase", "Bookcase", "living", [0.9, 0.35, 1.9], "wall", 0.6),
  dining_set_4: spec("dining_set_4", "Dining table for 4", "dining", [1.4, 1.7, 0.75], "free", 0.5),
  dining_set_6: spec("dining_set_6", "Dining table for 6", "dining", [1.9, 1.8, 0.75], "free", 0.5),
  sideboard: spec("sideboard", "Sideboard", "dining", [1.6, 0.45, 0.8], "wall", 0.6),
  kitchen_run: spec("kitchen_run", "Kitchen units", "kitchen", [2.4, 0.6, 0.9], "wall", 1),
  kitchen_island: spec("kitchen_island", "Kitchen island", "kitchen", [1.8, 0.9, 0.9], "free", 0.9),
  fridge: spec("fridge", "Fridge freezer", "kitchen", [0.7, 0.65, 1.85], "wall", 0.9),
  bed_single: spec("bed_single", "Single bed", "bedroom", [0.95, 2, 0.5], "wall", 0.6),
  bed_double: spec("bed_double", "Double bed", "bedroom", [1.45, 2.05, 0.5], "wall", 0.6),
  bed_king: spec("bed_king", "King bed", "bedroom", [1.65, 2.1, 0.5], "wall", 0.6),
  bedside_table: spec("bedside_table", "Bedside table", "bedroom", [0.45, 0.4, 0.55], "wall", 0),
  wardrobe: spec("wardrobe", "Wardrobe", "bedroom", [1.2, 0.6, 2.1], "wall", 0.8),
  chest_of_drawers: spec("chest_of_drawers", "Chest of drawers", "bedroom", [0.9, 0.45, 0.85], "wall", 0.7),
  desk: spec("desk", "Desk and chair", "office", [1.2, 1.1, 0.75], "wall", 0.3),
  bath: spec("bath", "Bath", "bathroom", [1.7, 0.75, 0.55], "wall", 0.6),
  shower: spec("shower", "Shower", "bathroom", [0.9, 0.9, 2], "wall", 0.6),
  toilet: spec("toilet", "Toilet", "bathroom", [0.4, 0.7, 0.8], "wall", 0.6),
  basin: spec("basin", "Basin", "bathroom", [0.6, 0.45, 0.85], "wall", 0.6),
  washing_machine: spec("washing_machine", "Washing machine", "utility", [0.6, 0.6, 0.85], "wall", 0.7),
  worktop: spec("worktop", "Worktop", "utility", [1.2, 0.6, 0.9], "wall", 0.8),
  shelving: spec("shelving", "Shelving", "utility", [1, 0.4, 1.9], "wall", 0.6),
  car: spec("car", "Car", "other", [1.85, 4.5, 1.5], "free", 0.6),
  corner_sofa: spec("corner_sofa", "Corner sofa", "living", [2.9, 2.2, 0.85], "wall", 0.4),
  fireplace: spec("fireplace", "Fireplace", "living", [1.6, 0.4, 1.25], "wall", 0.9),
  grand_piano: spec("grand_piano", "Grand piano", "living", [1.5, 2.3, 1], "free", 0.4),
  dining_set_10: spec("dining_set_10", "Dining table for 10", "dining", [3.1, 1.95, 0.75], "free", 0.6),
  freestanding_bath: spec("freestanding_bath", "Freestanding bath", "bathroom", [1.7, 0.8, 0.6], "free", 0.15),
  double_basin: spec("double_basin", "Double basin", "bathroom", [1.4, 0.5, 0.85], "wall", 0.7),
  swimming_pool: spec("swimming_pool", "Swimming pool", "leisure", [8, 3.5, 0.05], "free", 0.9),
  hot_tub: spec("hot_tub", "Hot tub", "leisure", [2.1, 2.1, 0.9], "free", 0.3),
  sauna: spec("sauna", "Sauna cabin", "leisure", [2, 1.6, 2.1], "wall", 0.7),
  lounger: spec("lounger", "Lounger", "leisure", [0.7, 1.9, 0.4], "wall", 0.1),
  treadmill: spec("treadmill", "Treadmill", "leisure", [0.9, 1.9, 1.4], "free", 0.3),
  exercise_bike: spec("exercise_bike", "Exercise bike", "leisure", [0.6, 1.2, 1.3], "free", 0.3),
  weight_bench: spec("weight_bench", "Weight bench", "leisure", [1.6, 1.5, 1.2], "free", 0.4),
  dumbbell_rack: spec("dumbbell_rack", "Dumbbell rack", "leisure", [1.6, 0.5, 0.95], "wall", 0.8),
  exercise_mat: spec("exercise_mat", "Exercise mat", "leisure", [0.7, 1.8, 0.02], "free", 0.15),
  cinema_screen: spec("cinema_screen", "Cinema screen", "leisure", [2.8, 0.15, 2.1], "wall", 1.6),
  cinema_seats: spec("cinema_seats", "Row of cinema seats", "leisure", [2.55, 1, 1.05], "free", 0.35),
  pool_table: spec("pool_table", "Pool table", "leisure", [2.35, 1.3, 0.82], "free", 1),
  table_tennis: spec("table_tennis", "Table tennis", "leisure", [2.74, 1.53, 0.76], "free", 0.9),
  bar_counter: spec("bar_counter", "Bar with stools", "leisure", [2.4, 1.7, 1.1], "wall", 0.4),
  wine_rack: spec("wine_rack", "Wine rack", "leisure", [1.2, 0.35, 2.1], "wall", 0.7),
  plant: spec("plant", "Plant", "other", [0.45, 0.45, 1.1], "free", 0),
  daybed: spec("daybed", "Daybed", "living", [1.95, 0.85, 0.75], "wall", 0.4),
  ottoman: spec("ottoman", "Footstool", "living", [0.65, 0.55, 0.42], "free", 0),
  side_table: spec("side_table", "Side table", "living", [0.45, 0.45, 0.52], "free", 0),
  console_table: spec("console_table", "Console table", "living", [1.25, 0.38, 0.78], "wall", 0.6),
  cabinet: spec("cabinet", "Display cabinet", "living", [1.1, 0.5, 1.95], "wall", 0.7),
  piano: spec("piano", "Upright piano", "living", [1.5, 0.6, 1.2], "wall", 0.8),
  dining_table: spec("dining_table", "Dining table", "dining", [1.8, 0.95, 0.75], "free", 0.7),
  dining_set_8: spec("dining_set_8", "Dining table for 8", "dining", [2.6, 1.9, 0.75], "free", 0.5),
  dining_set_round: spec("dining_set_round", "Round dining table for 4", "dining", [1.85, 1.85, 0.75], "free", 0.5),
  dining_chair: spec("dining_chair", "Dining chair", "dining", [0.47, 0.52, 0.86], "free", 0.2),
  bar_stool: spec("bar_stool", "Bar stool", "kitchen", [0.43, 0.43, 0.8], "free", 0),
  bench: spec("bench", "Bench", "dining", [1.2, 0.4, 0.46], "free", 0.3),
  cooker: spec("cooker", "Cooker", "kitchen", [0.6, 0.62, 0.9], "wall", 0.9),
  bunk_bed: spec("bunk_bed", "Bunk bed", "bedroom", [1.02, 2.06, 1.65], "wall", 0.6),
  cot: spec("cot", "Cot", "bedroom", [0.72, 1.3, 0.92], "free", 0.5),
  dressing_table: spec("dressing_table", "Dressing table", "bedroom", [1.1, 0.45, 1.4], "wall", 0.7),
  coat_stand: spec("coat_stand", "Coat stand", "other", [0.45, 0.45, 1.75], "free", 0),
  room_divider: spec("room_divider", "Room divider", "other", [1.5, 0.3, 1.7], "free", 0),
  floor_clock: spec("floor_clock", "Grandfather clock", "decor", [0.6, 0.36, 2.35], "wall", 0.3),
  basket: spec("basket", "Basket", "decor", [0.45, 0.4, 0.38], "free", 0),
  floor_lamp: spec("floor_lamp", "Floor lamp", "lighting", [0.45, 0.42, 1.55], "free", 0),
  table_lamp: spec("table_lamp", "Table lamp", "lighting", [0.28, 0.28, 0.46], "free", 0, "top"),
  pendant_light: spec("pendant_light", "Ceiling light", "lighting", [0.55, 0.55, 0.9], "free", 0, "ceiling"),
  ceiling_fan: spec("ceiling_fan", "Ceiling fan", "lighting", [1.46, 1.46, 0.52], "free", 0, "ceiling"),
  wall_light: spec("wall_light", "Wall light", "lighting", [0.15, 0.2, 0.28], "wall", 0, "wall", 1.6),
  rug: spec("rug", "Rug", "decor", [2.4, 1.7, 0.014], "free", 0, "rug"),
  mirror: spec("mirror", "Mirror", "decor", [0.75, 0.04, 0.9], "wall", 0, "wall", 1.1),
  wall_art: spec("wall_art", "Picture", "decor", [0.8, 0.04, 0.75], "wall", 0, "wall", 1.35),
  wall_shelf: spec("wall_shelf", "Wall shelf", "decor", [0.9, 0.24, 0.35], "wall", 0, "wall", 1.4),
  wall_clock: spec("wall_clock", "Wall clock", "decor", [0.4, 0.05, 0.4], "wall", 0, "wall", 1.6),
  vase: spec("vase", "Vase", "decor", [0.22, 0.22, 0.4], "free", 0, "top"),
  books: spec("books", "Books", "decor", [0.3, 0.22, 0.14], "free", 0, "top"),
  ornament: spec("ornament", "Ornament", "decor", [0.28, 0.24, 0.28], "free", 0, "top"),
  tabletop_plant: spec("tabletop_plant", "Small plant", "decor", [0.2, 0.2, 0.28], "free", 0, "top"),
  kitchenware: spec("kitchenware", "For the worktop", "kitchen", [0.3, 0.24, 0.26], "free", 0, "top"),
  towel_rail: spec("towel_rail", "Towel rail", "bathroom", [0.5, 0.12, 1.1], "wall", 0, "wall", 0.75),
  bathroom_cabinet: spec("bathroom_cabinet", "Bathroom cabinet", "bathroom", [0.6, 0.15, 0.7], "wall", 0, "wall", 1.25),
};

export const mountOf = (kind: FurnitureKind): FurnitureMount => FURNITURE_CATALOG[kind].mount;
/** Whether a piece takes up room on the floor, so nothing else can stand there. */
export const takesRoom = (kind: FurnitureKind): boolean => mountOf(kind) === "floor";

const OWN_SIZE: ReadonlySet<FurnitureKind> = new Set(["plant", "floor_lamp", "basket", "coat_stand"]);
/** Small things keep their own size and shape whichever design is shown, and are only made bigger or smaller as a whole. */
export const keepsOwnSize = (kind: FurnitureKind): boolean => OWN_SIZE.has(kind) || mountOf(kind) === "top" || mountOf(kind) === "ceiling";

/** Catalog order, grouped by category, for pickers. */
export const FURNITURE_BY_CATEGORY: ReadonlyArray<{ category: FurnitureCategory; kinds: FurnitureKind[] }> = FURNITURE_CATEGORIES.map((category) => ({
  category,
  kinds: Object.values(FURNITURE_CATALOG)
    .filter((s) => s.category === category)
    .map((s) => s.kind),
}));

/** What a room of each type usually holds, most useful first. */
export const ROOM_FURNITURE: Partial<Record<RoomType, FurnitureKind[]>> = {
  living: ["sofa_3", "sofa_2", "armchair", "coffee_table", "tv_unit", "rug", "floor_lamp", "bookcase", "side_table", "wall_art", "pendant_light", "plant", "ottoman", "cabinet", "console_table", "daybed", "table_lamp", "mirror", "piano", "corner_sofa", "fireplace", "grand_piano"],
  kitchen: ["kitchen_run", "fridge", "cooker", "kitchen_island", "bar_stool", "dining_set_4", "dining_set_round", "kitchenware", "pendant_light", "wall_shelf"],
  kitchen_dining: ["kitchen_run", "fridge", "cooker", "dining_set_6", "dining_set_4", "dining_set_round", "dining_set_8", "kitchen_island", "bar_stool", "kitchenware", "sideboard", "pendant_light", "rug", "wall_art", "dining_set_10", "corner_sofa"],
  dining: ["dining_set_6", "dining_set_4", "dining_set_8", "dining_set_round", "dining_table", "dining_chair", "bench", "sideboard", "cabinet", "pendant_light", "rug", "wall_art", "mirror", "plant", "dining_set_10"],
  bedroom: ["bed_double", "bed_single", "bunk_bed", "bedside_table", "table_lamp", "wardrobe", "chest_of_drawers", "dressing_table", "rug", "pendant_light", "wall_art", "mirror", "desk", "bench", "cot"],
  primary_bedroom: ["bed_king", "bed_double", "bedside_table", "table_lamp", "wardrobe", "chest_of_drawers", "dressing_table", "armchair", "bench", "rug", "pendant_light", "wall_art", "mirror", "floor_lamp"],
  bathroom: ["bath", "shower", "toilet", "basin", "mirror", "bathroom_cabinet", "towel_rail", "wall_light", "basket", "freestanding_bath", "double_basin"],
  ensuite: ["shower", "toilet", "basin", "mirror", "bathroom_cabinet", "towel_rail", "wall_light", "double_basin", "freestanding_bath"],
  wc: ["toilet", "basin", "mirror", "towel_rail"],
  utility: ["washing_machine", "worktop", "shelving", "basket"],
  office: ["desk", "bookcase", "armchair", "shelving", "floor_lamp", "table_lamp", "rug", "wall_art", "wall_shelf"],
  storage: ["shelving", "basket"],
  garage: ["car", "shelving", "worktop"],
  hall: ["console_table", "mirror", "coat_stand", "bench", "rug", "pendant_light", "wall_art", "shelving", "plant"],
  pool: ["swimming_pool", "lounger", "hot_tub", "sauna", "plant"],
  gym: ["treadmill", "exercise_bike", "weight_bench", "dumbbell_rack", "exercise_mat"],
  cinema: ["cinema_screen", "cinema_seats", "sofa_3"],
  games: ["pool_table", "table_tennis", "bar_counter", "sofa_3", "tv_unit"],
  library: ["bookcase", "armchair", "sofa_2", "desk", "fireplace"],
  wine_cellar: ["wine_rack", "shelving"],
  spa: ["sauna", "hot_tub", "shower", "lounger"],
  dressing: ["wardrobe", "chest_of_drawers", "armchair"],
  playroom: ["sofa_2", "shelving", "table_tennis", "desk", "exercise_mat"],
  pantry: ["shelving", "worktop"],
};

/** What a piece's own colour covers; kinds left out always look the same. */
export const COLOURED_PART: Partial<Record<FurnitureKind, "fabric" | "fronts" | "wood" | "body">> = {
  sofa_3: "fabric",
  sofa_2: "fabric",
  armchair: "fabric",
  bed_single: "fabric",
  bed_double: "fabric",
  bed_king: "fabric",
  kitchen_run: "fronts",
  kitchen_island: "fronts",
  worktop: "fronts",
  wardrobe: "fronts",
  coffee_table: "wood",
  tv_unit: "wood",
  bookcase: "wood",
  dining_set_4: "wood",
  dining_set_6: "wood",
  sideboard: "wood",
  bedside_table: "wood",
  chest_of_drawers: "wood",
  desk: "wood",
  basin: "wood",
  shelving: "wood",
  fridge: "body",
  corner_sofa: "fabric",
  cinema_seats: "fabric",
  lounger: "fabric",
  exercise_mat: "fabric",
  dining_set_10: "wood",
  double_basin: "wood",
  sauna: "wood",
  wine_rack: "wood",
  bar_counter: "fronts",
  daybed: "fabric",
  ottoman: "fabric",
  side_table: "wood",
  console_table: "wood",
  cabinet: "wood",
  piano: "wood",
  dining_table: "wood",
  dining_set_8: "wood",
  dining_set_round: "wood",
  bar_stool: "fabric",
  bench: "fabric",
  dining_chair: "wood",
  cooker: "body",
  bunk_bed: "wood",
  cot: "wood",
  dressing_table: "wood",
  coat_stand: "wood",
  room_divider: "wood",
  wall_shelf: "wood",
  bathroom_cabinet: "wood",
};

/** Pieces with a worktop of their own. */
export const hasWorktop = (kind: FurnitureKind) => kind === "kitchen_run" || kind === "kitchen_island" || kind === "worktop" || kind === "bar_counter";

/** Size limits for any piece, m. */
export const FURNITURE_LIMITS = { minSize: 0.02, maxSize: 25, minHeight: 0.005, maxHeight: 3 } as const;
