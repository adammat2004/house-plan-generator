import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { CSS2DObject } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import { DUSK_SKY } from "@/design/tokens";
import { shapeOnPlan, toPlot } from "@/domain/exterior/plotLay";
import { OPPOSITE_SIDE, rectRing } from "@/domain/geometry/outline";
import { difference, type MultiPolygon, type PolygonWithHoles } from "@/domain/geometry/polygons";
import type { Rect } from "@/domain/geometry/vector";
import { PAINT_SWATCH } from "@/domain/interior/paint";
import type { GroundSurface, RoomPaint } from "@/domain/plan/types";
import { lightFacing, sectionRoofFinish } from "@/domain/exterior/catalog";
import { takesWallColour } from "@/domain/project/exterior";
import { DOOR_COLOUR, EXTERIOR, FRAMES, OAK_FRAME, ROOF, WALL_COLOUR } from "./exteriorPalette";
import type { Appearance, InteriorStyle } from "@/domain/project/schema";
import { MATERIAL_FILL, PLAN_THEME, SITE_THEME } from "../konva/theme";
import { FINISH_TONE, finishTile, roomFinish, type FinishId, type OutdoorId } from "../scene/finishes";
import { finishCanvas } from "../scene/paintFinish";
import { FLOOR_TONE_SWATCH } from "@/domain/interior/furnitureColours";
import type { FurnitureTone } from "./furnitureModel";
import { modelFurnitureColour } from "../scene/style";
import { placementStyles, type FurnitureModels } from "./furnitureAssets";
import { footOf } from "../assets/manifest";
import { mountOf } from "@/domain/furniture/catalog";
import { windowOutline } from "./houseModel";
import type { Box, HouseModel } from "./houseModel";
import { Details, dressDoor, dressRoof, dressWall, glazedDoor, type Dressing } from "./exteriorDetail";
import { makeSurface, weathered, worldUVs, type Surface, type SurfaceId } from "./materialTextures";
import { fielded, fieldsRound } from "./countryside";
import { LAMP_LOT } from "./lampReach";
import { Planting } from "./planting";
import { gardenThings, poolOpenings, thingRects } from "./gardenThings";
import { SkyDome, type SkyLook } from "./skyDome";
import { makeFloor, woodTexture, type FloorSurface } from "./interiorTextures";
import { roofSurfaces, type P3, type RoofPiece } from "./roofModel";
import { trimsOf, type Trim } from "./trims";

/**
 * Meshes, materials and light for a HouseModel, shared by the interactive
 * viewer and the off-screen stills renderer. Plan (x, y) maps to three
 * (x, −z), height to +y.
 */

export type Lighting = "morning" | "midday" | "evening" | "night";
export type Ground = "lawn" | "gravel" | "paving";
export type Sky = "clear" | "overcast";

export interface BuildOptions {
  appearance: Appearance;
  ground: Ground;
  landscape: boolean;
  /** Dimension labels as HTML overlays; only the interactive viewer shows them. */
  labels: boolean;
  /** The house is being pulled about: the garden's planting stays as it was until it's let go. */
  moving?: boolean;
}

export interface LightOptions {
  lighting: Lighting;
  sky: Sky;
  shadows: boolean;
  sunAzimuth: number;
  /** Degrees clockwise from up the plan to north, once the site says; the sun keeps to the real compass. */
  north?: number;
}

export interface LightTarget {
  scene: THREE.Scene;
  renderer: THREE.WebGLRenderer;
  hemi: THREE.HemisphereLight;
  sun: THREE.DirectionalLight;
  nightLights: THREE.Group;
}

/** Floors in 3D are painted at this density, px per metre. */
const FLOOR_DENSITY = 256;

/** The drawn surface for each outside wall finish; finishes not listed stay a plain colour. */
const FACING_SURFACE: Partial<Record<Appearance["exterior"], SurfaceId>> = {
  brick: "brick",
  painted_brick: "painted_brick",
  stone: "stone",
  timber: "timber",
  weatherboard: "weatherboard",
  white_render: "render",
  dark_render: "render",
  limestone: "ashlar",
  charred_timber: "timber",
  metal: "zinc",
  concrete: "concrete",
  half_timbered: "render",
  plaster_posts: "render",
  logs: "logs",
};
/** Finishes drawn with another's surface, darkened or coloured to this. */
const STAIN: Partial<Record<Appearance["exterior"] | Appearance["roof"], string>> = { charred_timber: "#4a4644", metal: "#7d858c", copper: "#86bfa8" };
/** Facings whose surface is a near-white texture the wall colour tints; the rest carry their own colours. */
const TINTED_SURFACE = new Set<SurfaceId>(["painted_brick", "render", "weatherboard", "membrane"]);
const ROOF_SURFACE: Partial<Record<Appearance["roof"], SurfaceId>> = { slate: "slate", tile: "clay_tile", zinc: "zinc", membrane: "membrane", shingle: "shingle", copper: "zinc", thatch: "thatch", living: "lawn" };

/** How far each surface's colour strays, over patches how wide, and how grimy the foot of it gets. */
const WEATHER: Partial<Record<SurfaceId, [amount: number, patch: number, grime?: number]>> = {
  brick: [0.16, 1.1, 0.22],
  painted_brick: [0.05, 1.4, 0.16],
  stone: [0.14, 0.9, 0.2],
  ashlar: [0.1, 1.1, 0.18],
  thatch: [0.22, 1.2],
  timber: [0.16, 0.7, 0.14],
  weatherboard: [0.05, 1.5, 0.14],
  logs: [0.14, 0.9, 0.16],
  render: [0.05, 1.7, 0.16],
  slate: [0.2, 1.3],
  clay_tile: [0.22, 1.1],
  shingle: [0.18, 1.2],
  zinc: [0.08, 1.8],
  lawn: [0.26, 3.2],
  asphalt: [0.14, 2.4],
  gravel: [0.12, 1.2],
  concrete: [0.12, 1.3],
};

/** A material and, when it's textured, the tile size its UVs are laid at. */
interface Finish {
  material: THREE.Material;
  size: [number, number] | null;
  /** Trimmed round a flat roof's edge rather than wrapped over it. */
  edged?: boolean;
}

/** Pattern textures, made once per owner and shared by its materials. */
export class TextureCache {
  private readonly made = new Map<string, THREE.Texture | null>();
  /**
   * Full detail: surface relief (normal maps) and sky reflections. Off where
   * WebGL runs in software, with no graphics card to help, as those cost a
   * frame rate the view can't spare there; the textures' colours still show.
   */
  detail = true;

  get(kind: "fade"): THREE.Texture | null {
    if (!this.made.has(kind)) this.made.set(kind, fadeTexture());
    return this.made.get(kind) ?? null;
  }

  /** A facing or roof surface: colour and normal maps at real-world scale. */
  surface(id: SurfaceId): Surface | null {
    const key = `surface:${id}`;
    if (!this.made.has(key)) {
      const made = makeSurface(id, this.detail);
      this.made.set(key, made?.map ?? null);
      if (made) {
        if (made.normalMap) this.made.set(`${key}:normal`, made.normalMap);
        this.surfaces.set(id, made);
      }
    }
    return this.surfaces.get(id) ?? null;
  }

  private readonly surfaces = new Map<SurfaceId, Surface>();

  /** A floor finish as on the plan, one texture repeat per tile (floor UVs are in metres). */
  floor(finish: FinishId | OutdoorId): THREE.Texture | null {
    const key = `floor:${finish}`;
    if (!this.made.has(key)) {
      const tile = finishTile(finish);
      const canvas = finishCanvas(tile, FLOOR_DENSITY);
      let texture: THREE.CanvasTexture | null = null;
      if (canvas) {
        texture = new THREE.CanvasTexture(canvas);
        texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.anisotropy = 4;
        texture.repeat.set(1 / tile.width, 1 / tile.height);
      }
      this.made.set(key, texture);
    }
    return this.made.get(key) ?? null;
  }

  private planted: Planting | null = null;

  /** Trees, hedges and grass, made the first time a garden needs them. */
  planting(): Planting {
    return (this.planted ??= new Planting());
  }

  /** A room's floor close up: the plan's pattern with its grain, joints and sheen. */
  roomFloor(finish: FinishId): FloorSurface | null {
    let made = this.floors.get(finish);
    if (made === undefined) {
      this.floors.set(finish, (made = makeFloor(finish, this.detail)));
      if (made) this.made.set(`room:${finish}`, made.map);
      if (made?.bump) this.made.set(`room:${finish}:bump`, made.bump);
    }
    return made;
  }

  private readonly floors = new Map<FinishId, FloorSurface | null>();

  /** A texture made elsewhere, kept and freed with the rest. */
  keep(key: string, make: () => THREE.Texture | null): THREE.Texture | null {
    if (!this.made.has(key)) this.made.set(key, make());
    return this.made.get(key) ?? null;
  }

  owns(texture: THREE.Texture): boolean {
    return [...this.made.values()].includes(texture);
  }

  dispose() {
    for (const t of this.made.values()) t?.dispose();
    this.made.clear();
    this.surfaces.clear();
    this.planted?.dispose();
    this.planted = null;
    this.floors.clear();
  }
}

/** Muted, so the house stays the subject. */
const GROUND: Record<Ground, string> = { lawn: "#a9b48f", gravel: "#cfc7b6", paving: "#d9d1c3" };
/** Ground radius, m. It fades into the sky from about halfway out, so there's no horizon line. */
const GROUND_RADIUS = 60;
/** In full detail the ground runs on into the haze instead. */
const FIELD_RADIUS = 380;
/** Half the length of the street, m. */
const STREET = 150;
const CANOPY = ["#7f9467", "#93a57a"];
const STEM = "#4b443c";
const FURNITURE: Record<FurnitureTone, { color: string; roughness: number }> = {
  fabric: { color: "#b9b2a6", roughness: 0.95 },
  cushion: { color: "#cec7ba", roughness: 0.95 },
  wood: { color: "#a9825a", roughness: 0.7 },
  white: { color: "#f2f0eb", roughness: 0.5 },
  dark: { color: "#3a3f42", roughness: 0.6 },
  worktop: { color: "#8f8a82", roughness: 0.4 },
  water: { color: "#cfe0e8", roughness: 0.15 },
  leaf: { color: "#6f8f4f", roughness: 0.9 },
  linen: { color: "#f4f1ea", roughness: 0.95 },
  duvet: { color: "#b9c6cf", roughness: 0.95 },
  glass: { color: "#a9c7da", roughness: 0.05 },
  paint: { color: "#8d969d", roughness: 0.35 },
  steel: { color: "#c3c6c7", roughness: 0.34 },
  pool: { color: "#5fb4cc", roughness: 0.06 },
  poolTile: { color: "#cfe4ea", roughness: 0.3 },
  baize: { color: "#3f7a5c", roughness: 0.95 },
  ember: { color: "#e08a4a", roughness: 0.9 },
  screen: { color: "#dfe6ec", roughness: 0.4 },
};

const LIGHTS: Record<Lighting, { azimuth: number; elevation: number; sun: string; sunPower: number; sky: string; ground: string; hemi: number; background: string }> = {
  morning: { azimuth: 100, elevation: 20, sun: "#ffdcb0", sunPower: 2.3, sky: "#d6e4f1", ground: "#c9bea9", hemi: 1.15, background: "#dfe8ee" },
  midday: { azimuth: 160, elevation: 58, sun: "#fff4e3", sunPower: 2.8, sky: "#d8e6f2", ground: "#bfb39c", hemi: 1.1, background: "#dfe8f0" },
  evening: { azimuth: 236, elevation: 14, sun: "#ffd3b0", sunPower: 2.2, sky: "#cfc4ee", ground: "#8f8398", hemi: 1.25, background: "#b4668a" },
  night: { azimuth: 210, elevation: 40, sun: "#9fb4d8", sunPower: 0.35, sky: "#2a3550", ground: "#141821", hemi: 0.35, background: "#1c2230" },
};

let duskSky: THREE.CanvasTexture | null = null;

/** The evening sky behind the simpler scene: the same colours, top to horizon, as Home's (--dusk). One for every scene. */
function duskBackground(): THREE.Texture | null {
  if (duskSky || typeof document === "undefined") return duskSky;
  const canvas = document.createElement("canvas");
  canvas.width = 2;
  canvas.height = 512;
  const g = canvas.getContext("2d");
  if (!g) return null;
  const gradient = g.createLinearGradient(0, 0, 0, 512);
  // The ground covers the lower part of most views, so the horizon's colour is reached above the bottom.
  DUSK_SKY.forEach((colour, i) => gradient.addColorStop([0, 0.34, 0.66][i], colour));
  g.fillStyle = gradient;
  g.fillRect(0, 0, 2, 512);
  duskSky = new THREE.CanvasTexture(canvas);
  duskSky.colorSpace = THREE.SRGBColorSpace;
  return duskSky;
}

/** Opaque in the middle, clear at the rim: the ground's alpha map, so the site melts into the sky. */
function fadeTexture(): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  const g = canvas.getContext("2d");
  if (!g) return null;
  const gradient = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  gradient.addColorStop(0, "#ffffff");
  gradient.addColorStop(0.45, "#ffffff");
  gradient.addColorStop(1, "#000000");
  g.fillStyle = gradient;
  g.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(canvas);
}

/** Flat shapes on the plan raised into slabs `height` tall, standing at `y`; their texture, if any, is laid in metres. */
function extrude(shapes: MultiPolygon, height: number, material: THREE.Material, y: number, shadows = false): THREE.Object3D {
  const outline = shapes.map((polygon) => {
    const shape = new THREE.Shape(polygon.outer.map((p) => new THREE.Vector2(p.x, p.y)));
    shape.holes.push(...polygon.holes.map((hole) => new THREE.Path(hole.map((p) => new THREE.Vector2(p.x, p.y)))));
    return shape;
  });
  if (!outline.length) return new THREE.Group();
  const geometry = new THREE.ExtrudeGeometry(outline, { depth: height, bevelEnabled: false });
  geometry.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.y = y;
  mesh.receiveShadow = true;
  mesh.castShadow = shadows;
  return mesh;
}

export function buildHouse(group: THREE.Group, model: HouseModel, opts: BuildOptions, textures: TextureCache, models?: FurnitureModels): THREE.Mesh[] {
  const floors: THREE.Mesh[] = [];
  const { appearance } = opts;
  const std = (color: string, extra: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.92, metalness: 0, ...extra });
  // Inside faces sit a hair behind in depth, so where one meets an outside face at an edge
  // (a window's reveal against the wall's face) the outside face wins, with no flickering line.
  const behind = { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 };
  const interior = std(PLAN_THEME.paper, behind);
  const top = std(PLAN_THEME.wallFill, behind);
  /** A textured material: the surface's maps at true scale, tinted where the surface takes a colour. */
  const surfaced = (id: SurfaceId | undefined, tint: string, extra: THREE.MeshStandardMaterialParameters = {}): Finish | null => {
    const surface = id ? textures.surface(id) : null;
    if (!id || !surface) return null;
    const material = std(TINTED_SURFACE.has(id) ? tint : "#ffffff", {
      map: surface.map,
      ...(surface.normalMap ? { normalMap: surface.normalMap, normalScale: new THREE.Vector2(surface.normalScale, surface.normalScale) } : {}),
      roughness: surface.roughness,
      metalness: surface.metalness ?? 0,
      ...extra,
    });
    if (textures.detail && WEATHER[id]) weathered(material, ...WEATHER[id]);
    return { material, size: surface.size };
  };
  const stain = (finish: Appearance["exterior"] | Appearance["roof"]) => (STAIN[finish] ? { color: STAIN[finish] } : {});
  // A facing: brick, timber and stone show their own colours; painted finishes take the chosen wall colour.
  const facings = new Map<string, Finish>();
  const facing = (finish: Appearance["exterior"], colour: Appearance["wallColour"]): Finish => {
    const key = `${finish}/${colour ?? ""}`;
    let made = facings.get(key);
    if (!made) {
      const tint = colour && takesWallColour(finish) ? WALL_COLOUR[colour] : EXTERIOR[finish];
      made = surfaced(FACING_SURFACE[finish], tint, stain(finish)) ?? { material: std(tint), size: null };
      facings.set(key, made);
    }
    return made;
  };
  const house = facing(appearance.exterior, appearance.wallColour);
  const light = facing(lightFacing(appearance.exterior), appearance.wallColour);
  const frame = std(FRAMES[appearance.frames], { roughness: 0.45 });
  // Glass: dark and reflective from outside, as windows look by day; the sky shows in it from the environment.
  const glass = textures.detail
    ? new THREE.MeshPhysicalMaterial({ color: "#c4d2d6", transparent: true, opacity: 0.12, roughness: 0.02, metalness: 0, reflectivity: 0.5, depthWrite: false })
    : new THREE.MeshStandardMaterial({ color: "#8fa9b8", transparent: true, opacity: 0.4, roughness: 0.05, metalness: 0.2, depthWrite: false });
  const outerGlass = textures.detail ? daylitGlass() : glass;
  // A glazed door is one sheet seen from both sides, so it has glass of its own to clear from inside.
  const doorGlass = textures.detail ? daylitGlass() : glass;
  // Marked so the view from inside can clear its tint; a shower's or a car's glass is its own.
  glass.userData.windowGlass = doorGlass.userData.windowGlass = true;
  const clearGlass = std("#cfdde2", { transparent: true, opacity: 0.22, roughness: 0.05, depthWrite: false });
  const door = std("#f1eee7", { roughness: 0.5 });
  const handle = std("#a9a59d", { roughness: 0.32, metalness: 0.85 });
  const garage = std("#efede7", { roughness: 0.7 });
  const seam = std("#77736b", { roughness: 0.9 });
  const frontDoor = std(DOOR_COLOUR[appearance.doorColour ?? "white"], { roughness: 0.55 });
  const coverings = new Map<Appearance["roof"], Finish>();
  const covering = (finish: Appearance["roof"]): Finish => {
    let made = coverings.get(finish);
    if (!made) coverings.set(finish, (made = surfaced(ROOF_SURFACE[finish], ROOF[finish], stain(finish)) ?? { material: std(ROOF[finish], { roughness: 0.75, metalness: finish === "zinc" ? 0.4 : 0 }), size: null }));
    if (finish === "living") made.edged = true;
    return made;
  };
  const roofFinish = covering(appearance.roof);
  /** What covers a piece of roof: a wing's or extension's own, where it has one. */
  const coveringOf = (r: Pick<RoofPiece, "form" | "roofFinish">) => (r.form ? covering(sectionRoofFinish(r.form, r.roofFinish, appearance.roof)) : roofFinish);
  const wood = textures.keep("inside:wood", woodTexture);
  const stair = std("#c9ab84", { roughness: 0.6, ...(wood ? { map: wood } : {}) });
  const riser = std("#f1eee7", { roughness: 0.7 });
  const deck = (textures.detail && surfaced("concrete", "#ffffff")?.material) || std(SITE_THEME.paving, { roughness: 0.9 });
  const pot = std("#a45f45", { roughness: 0.8 });
  const solarMap = textures.keep("solar", solarCells);
  const solar = std(solarMap ? "#ffffff" : "#1b2740", { roughness: 0.22, metalness: 0.35, ...(solarMap ? { map: solarMap } : {}) });
  const timber = surfaced("timber", "#ffffff") ?? { material: std("#a9825a", { roughness: 0.8 }), size: null };

  // Deep eaves are seen from below: boarded where the rafters show or under thatch, else plastered. A floating flat roof is boarded too.
  const boarded = appearance.trim === "rafters" || appearance.roof === "thatch" || (appearance.roofForm ?? "flat") === "flat";
  const soffit: Finish | null = appearance.eaves !== "deep" && appearance.trim !== "rafters" ? null : boarded ? timber : { material: std("#e9e3d6"), size: null };

  const paints = new Map<RoomPaint, THREE.Material>();
  const paint = (colour: RoomPaint) => {
    if (!paints.has(colour)) paints.set(colour, std(PAINT_SWATCH[colour].shade, behind));
    return paints.get(colour)!;
  };

  const furniture = new Map<string, THREE.Material>();
  const furnitureMaterial = (tone: FurnitureTone, roomStyle?: InteriorStyle, own?: Pick<Box, "colour" | "roughness">) => {
    const style = roomStyle ?? appearance.interiorStyle;
    const key = `${style ?? ""}/${tone}/${own?.colour ?? ""}`;
    if (!furniture.has(key)) {
      const { color, roughness } = FURNITURE[tone];
      // Woods, fabrics and bedding follow the interior style, the room's own where it has one.
      const map = tone === "wood" ? textures.keep("inside:wood", woodTexture) : null;
      furniture.set(key, tone === "glass" ? clearGlass : std(own?.colour ?? modelFurnitureColour(style, tone) ?? color, { roughness: own?.roughness ?? roughness, ...(tone === "steel" ? { metalness: 0.6 } : tone === "pool" ? { transparent: true, opacity: 0.72 } : {}), ...(map ? { map } : {}) }));
    }
    return furniture.get(key)!;
  };
  // Furniture from the asset library where its model has loaded; the rest stays boxes.
  const modelled = new Set<string>();
  const styleOf = placementStyles(model.furniture, appearance.interiorStyle);
  for (const { item, z, cap, style, metal, among, ceiling = Infinity } of models ? (model.furniture ?? []) : []) {
    const object = models!.instance(item, style ?? appearance.interiorStyle, metal);
    if (!object) continue;
    object.position.y = z + (among ? footOf(item, among, ceiling, styleOf) : 0);
    // A light's flex is as long as the room is high: any more of it is above the ceiling.
    const top = mountOf(item.kind) === "ceiling" ? Math.min(cap, ceiling) : cap;
    if (Number.isFinite(top)) cutModel(object, z + top);
    group.add(object);
    modelled.add(item.id);
  }
  // Sills, lintels, gutters and the like, drawn together at the end.
  const details = new Details();
  const stoneSill = surfaced("concrete", "#ffffff")?.material ?? std("#b4b0a6");
  const dressings = new Map<Appearance["exterior"], Dressing>();
  const dressing = (finish: Appearance["exterior"]): Dressing => {
    let made = dressings.get(finish);
    if (!made) {
      const boarded = finish === "timber" || finish === "weatherboard" || finish === "charred_timber" || finish === "metal" || finish === "half_timbered" || finish === "plaster_posts" || finish === "logs";
      const { material, size } = facing(finish, finish === appearance.exterior ? appearance.wallColour : undefined);
      made = {
        sill: boarded ? frame : stoneSill,
        lintel: finish === "brick" || finish === "painted_brick" ? { material, size, upright: true } : finish === "stone" || finish === "limestone" ? { material: stoneSill, size: null, upright: false } : null,
        plinth: finish === "stone" ? null : stoneSill,
      };
      dressings.set(finish, made);
    }
    return made;
  };
  const frames = model.boxes.filter((b) => b.kind === "frame");
  const atWindow = (sill: Box) => frames.some((f) => Math.abs(f.z0 - sill.z0 - sill.height) < 0.01 && Math.hypot(f.center.x - sill.center.x, f.center.y - sill.center.y) < 0.05);
  for (const box of model.boxes) {
    if (box.furnitureId && modelled.has(box.furnitureId)) continue;
    // Of the cladding, only a dormer's and a bay's may have no finish of its own.
    const own = box.finish ? facing(box.finish.exterior, box.finish.colour) : box.kind === "cladding" && !box.groundId ? light : null;
    const mesh = boxMesh(box, { interior, top, exterior: own ?? house, paint, frame, glass, outerGlass, door, garage, seam, frontDoor, outsideWalls: model.externalWallIds, roof: coveringOf(box), soffit: box.kind === "roof" && !box.elementId && !box.groundId && !box.section ? soffit : null, stair, riser, deck, pot, pane: clearGlass, timber, solar, furniture: furnitureMaterial });
    // Outside doors have their own, with the rest of their detail.
    const outside = box.kind === "door" && !!box.wallId && !!model.externalWallIds?.has(box.wallId);
    const dressed = outside && (textures.detail || glazedDoor(box));
    if (dressed && glazedDoor(box)) mesh.material = doorGlass;
    if (dressed) dressDoor(mesh, box, { frame, leaf: frontDoor, metal: handle });
    else if (box.kind === "door") addHandles(mesh, box, model, handle);
    // What a click on it picks: a porch, chimney or dormer, a door or window, or the outside wall it's part of.
    if (box.elementId) mesh.userData.elementId = box.elementId;
    else if (box.groundId) mesh.userData.groundId = box.groundId;
    else if (box.outward && box.wallId) mesh.userData.outsideWallId = box.wallId;
    if ((box.kind === "roof" && !box.openingId && !box.groundId) || box.kind === "parapet") mesh.userData.roof = true;
    if (box.section) mesh.userData.section = box.section;
    if (box.openingId) mesh.userData.openingId = box.openingId;
    if (box.furnitureId) mesh.userData.furnitureId = box.furnitureId;
    // An inside door, which the view from a room shuts.
    if (box.kind === "door" && box.wallId && !model.externalWallIds?.has(box.wallId)) mesh.userData.leaf = true;
    if (box.furnitureId) mesh.userData.furnitureId = box.furnitureId;
    // Everything else stays put, so it can be drawn with the rest of its material (see `batch`).
    if (!box.elementId && !box.groundId && box.kind !== "door") mesh.userData.still = true;
    group.add(mesh);
    if (!textures.detail) continue;
    if (!outside && box.outward) dressWall(details, box, dressing(box.finish?.exterior ?? appearance.exterior), box.kind === "sill" && atWindow(box) && !box.plain);
  }
  const ridges = new Map<Appearance["roof"], THREE.Material>();
  const ridgeOf = (finish: Appearance["roof"]) => {
    if (!ridges.has(finish)) ridges.set(finish, std(ROOF[finish], { roughness: finish === "zinc" || finish === "copper" ? 0.4 : 0.8, metalness: finish === "zinc" || finish === "copper" ? 0.55 : 0 }));
    return ridges.get(finish)!;
  };
  const middleOf = (pieces: readonly RoofPiece[]) => {
    const n = pieces.length * 2;
    return { x: pieces.reduce((t, { rect }) => t + rect.minX + rect.maxX, 0) / n, y: pieces.reduce((t, { rect }) => t + rect.minY + rect.maxY, 0) / n };
  };
  const strawOf = (roof: Finish) => (roof === coverings.get("thatch") && roof.size ? { material: roof.material, size: roof.size } : null);
  // The house's roof as one, then each wing's and extension's own in its covering.
  const sections = new Map<string, RoofPiece[]>();
  for (const piece of model.roofs ?? []) {
    const key = piece.section?.id ?? "";
    sections.set(key, [...(sections.get(key) ?? []), piece]);
  }
  for (const pieces of sections.values()) {
    const { section, finish } = pieces[0];
    const mesh = roofMesh(pieces, coveringOf(pieces[0]), frame, finish ? facing(finish.exterior, finish.colour) : house, section ? null : soffit);
    if (textures.detail) dressRoof(details, roofSurfaces(pieces), frame, ridgeOf(pieces[0].roofFinish ?? appearance.roof), middleOf(pieces), 1, strawOf(coveringOf(pieces[0])));
    mesh.traverse((o) => Object.assign(o.userData, { roof: true, ...(section ? { section } : {}) }));
    group.add(mesh);
  }
  const oak = std(OAK_FRAME, { roughness: 0.85 });
  const stonework = surfaced("render", "#efe9dc") ?? { material: std("#efe9dc"), size: null };
  for (const trim of trimsOf(model, appearance)) addTrim(details, trim, trim.of === "oak" ? { material: oak, size: null } : trim.of === "stone" ? stonework : timber);
  group.add(details.group());
  // Each porch's and dormer's roof on its own, so it can be picked and moved with the rest of it.
  const elementRoofs = new Map<string, RoofPiece[]>();
  for (const piece of model.elementRoofs ?? []) {
    const key = piece.elementId ?? piece.groundId ?? "";
    elementRoofs.set(key, [...(elementRoofs.get(key) ?? []), piece]);
  }
  for (const pieces of elementRoofs.values()) {
    const { elementId, groundId, finish } = pieces[0];
    const mesh = roofMesh(pieces, coveringOf(pieces[0]), frame, finish ? facing(finish.exterior, finish.colour) : groundId ? house : light);
    if (textures.detail) {
      const small = new Details();
      dressRoof(small, roofSurfaces(pieces), frame, ridgeOf(pieces[0].form ? sectionRoofFinish(pieces[0].form, undefined, appearance.roof) : appearance.roof), middleOf(pieces), 0.6, strawOf(coveringOf(pieces[0])));
      mesh.add(small.group());
    }
    if (elementId || groundId) mesh.traverse((o) => Object.assign(o.userData, elementId ? { elementId } : { groundId }));
    group.add(mesh);
  }

  // Floors as thin slabs following each room's outline.
  for (const floor of model.floors) {
    const shapes = floor.polygons.map((polygon) => {
      const shape = new THREE.Shape(polygon.outer.map((p) => new THREE.Vector2(p.x, p.y)));
      shape.holes.push(...polygon.holes.map((hole) => new THREE.Path(hole.map((p) => new THREE.Vector2(p.x, p.y)))));
      return shape;
    });
    if (!shapes.length) continue;
    const geometry = new THREE.ExtrudeGeometry(shapes, { depth: 0.04, bevelEnabled: false });
    geometry.rotateX(-Math.PI / 2);
    // The same finish as the plan: the room's own, else the one its use usually has.
    const finish = roomFinish({ floorMaterial: floor.material, type: floor.type });
    const surface = finish ? textures.roomFloor(finish) : null;
    const color = finish ? FINISH_TONE[finish] : floor.material ? MATERIAL_FILL[floor.material] : "#e6d5bb";
    const material = std(surface?.tint ?? color, surface ? { map: surface.map, roughness: surface.roughness, ...(surface.bump ? { bumpMap: surface.bump, bumpScale: 1.2 } : {}) } : {});
    // Wood stained darker, greyed or bleached: the same boards, tinted.
    if (floor.tone && (finish === "herringbone" || finish === "boards" || finish === "vinyl")) material.color.multiply(new THREE.Color(FLOOR_TONE_SWATCH[floor.tone].tint));
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.y = floor.z ?? 0;
    mesh.receiveShadow = true;
    mesh.userData = { roomId: floor.roomId, baseColor: material.color.getHex() };
    floors.push(mesh);
    group.add(mesh);
  }

  layPaving(group, model, textures, surfaced, std);
  const things = gardenThings(model.things ?? [], {
    std,
    facing: (finish) => facing(finish, undefined),
    timber,
    stone: stoneSill,
    keep: (key, make) => textures.keep(key, make),
    planting: textures.detail && model.things?.length ? textures.planting() : null,
    moving: !!opts.moving,
  });
  for (const thing of things) group.add(thing);
  if (textures.detail) {
    if (model.outside) layOut(group, model, opts, textures, surfaced);
  } else simpleSite(group, model, opts, textures, std);

  for (const label of opts.labels ? model.labels : []) {
    const div = document.createElement("div");
    div.className = label.kind === "room" ? "three-label is-room" : "three-label";
    div.textContent = label.text;
    if (label.detail) {
      const detail = document.createElement("small");
      detail.textContent = label.detail;
      div.appendChild(detail);
    }
    const object = new CSS2DObject(div);
    object.position.set(label.at.x, label.z, -label.at.y);
    group.add(object);
  }
  return floors;
}

/** What each patio or driveway is laid in: its drawn surface close up, and its plain colour. */
const LAID: Record<GroundSurface, { surface: SurfaceId | null; colour: string }> = {
  paving: { surface: null, colour: SITE_THEME.paving },
  brick: { surface: "brick", colour: "#a5634d" },
  gravel: { surface: "gravel", colour: "#cfc4ae" },
  tarmac: { surface: "asphalt", colour: "#5b5c5d" },
  concrete: { surface: "concrete", colour: "#bdbab2" },
  decking: { surface: "timber", colour: "#a9825a" },
};

/** The plan's patios and driveways, a little up from the garden's own path and gravel; decking stands higher, on its joists. */
function layPaving(group: THREE.Group, model: HouseModel, textures: TextureCache, surfaced: (id: SurfaceId | undefined, tint: string) => Finish | null, std: (color: string, extra?: THREE.MeshStandardMaterialParameters) => THREE.MeshStandardMaterial) {
  model.paving.forEach(({ id, kind, surface, shape }, i) => {
    const { surface: drawn, colour } = LAID[surface];
    const slabs = surface === "paving" ? textures.floor("paving") : null;
    const finish = (drawn && surfaced(drawn, "#ffffff")) ?? { material: slabs ? std(textures.detail ? "#d6cdbd" : "#ffffff", { map: slabs }) : std(colour), size: null };
    // Where two lie over each other the later shows, rather than both at once.
    const height = (surface === "decking" ? 0.12 : kind === "patio" ? 0.045 : 0.038) + i * 0.0015;
    const mesh = extrude(shape, height, finish.material, 0);
    if (finish.size && mesh instanceof THREE.Mesh) worldUVs(mesh.geometry, new THREE.Matrix4(), finish.size);
    mesh.userData.groundId = id;
    group.add(mesh);
  });
}

/** The ground: a disc, or a width by a depth, round a point, open where pools are sunk into it and over the way down to a basement, so neither is lawned over. Paving hugs the house, so only the way down is cut from it. */
function groundShape(size: number | [number, number], cx: number, cy: number, model: HouseModel): THREE.BufferGeometry {
  const holes = [...(model.wells ?? []).map(rectRing), ...(typeof size === "number" ? poolOpenings(model.things ?? []) : [])];
  if (!holes.length) return typeof size === "number" ? new THREE.CircleGeometry(size, 96) : new THREE.PlaneGeometry(...size);
  const [w, d] = typeof size === "number" ? [size * 2, size * 2] : size;
  const shape = new THREE.Shape();
  if (typeof size === "number") shape.absarc(0, 0, size, 0, Math.PI * 2);
  else shape.setFromPoints([new THREE.Vector2(-w / 2, -d / 2), new THREE.Vector2(w / 2, -d / 2), new THREE.Vector2(w / 2, d / 2), new THREE.Vector2(-w / 2, d / 2)]);
  shape.holes.push(...holes.map((ring) => new THREE.Path(ring.map((p) => new THREE.Vector2(p.x - cx, p.y - cy)))));
  const geometry = new THREE.ShapeGeometry(shape, 96);
  // Its pictures lie across the whole of it, as they do on a plain disc.
  const at = geometry.getAttribute("position");
  const uv = geometry.getAttribute("uv");
  for (let i = 0; i < at.count; i++) uv.setXY(i, at.getX(i) / w + 0.5, at.getY(i) / d + 0.5);
  return geometry;
}

/** The garden drawn plainly, for machines with no graphics card: flat colours, and rounded trees. */
function simpleSite(group: THREE.Group, model: HouseModel, opts: BuildOptions, textures: TextureCache, std: (color: string, extra?: THREE.MeshStandardMaterialParameters) => THREE.MeshStandardMaterial) {
  if (model.outside) {
    const o = model.outside;
    const cx = (o.minX + o.maxX) / 2;
    const cy = (o.minY + o.maxY) / 2;
    const fade = textures.get("fade");
    const ground = new THREE.Mesh(
      groundShape(GROUND_RADIUS, cx, cy, model),
      std(opts.landscape ? GROUND[opts.ground] : "#e7e3db", fade ? { alphaMap: fade, transparent: true } : {}),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(cx, -0.02, -cy);
    ground.receiveShadow = true;
    // First among the see-through things, so glass seen against the ground keeps its tint.
    ground.renderOrder = -1;
    group.add(ground);
    if (!model.site) {
      const apron = new THREE.Mesh(groundShape([o.maxX - o.minX + 2.4, o.maxY - o.minY + 2.4], cx, cy, model), std(SITE_THEME.paving));
      apron.rotation.x = -Math.PI / 2;
      apron.position.set(cx, -0.01, -cy);
      apron.receiveShadow = true;
      group.add(apron);
    }
  }
  if (model.site) {
    const stem = std(STEM);
    const leaves = CANOPY.map((c) => std(c, { roughness: 1 }));
    // The garden: gravel round the walls, the terrace and path a step up from it, and hedges on the boundary.
    const paving = textures.floor("paving");
    group.add(
      extrude(model.site.apron, 0.01, std(SITE_THEME.gravel), -0.005),
      extrude(model.site.terrace, 0.03, std(paving ? "#ffffff" : SITE_THEME.paving, paving ? { map: paving } : {}), 0),
      extrude(model.site.path, 0.03, std(paving ? "#ffffff" : SITE_THEME.paving, paving ? { map: paving } : {}), 0),
      extrude(model.site.hedges, 1.1, std(SITE_THEME.hedge, { roughness: 1 }), 0, true),
    );
    // Soft, rounded trees: a short dark stem under two or three overlapping canopies.
    const ball = new THREE.SphereGeometry(1, 20, 14);
    model.site.trees.forEach((t, i) => {
      const tree = new THREE.Group();
      const height = 0.9 + t.r * 0.6;
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, height + t.r * 0.4, 8), stem);
      trunk.position.y = (height + t.r * 0.4) / 2;
      trunk.castShadow = true;
      tree.add(trunk);
      const material = leaves[i % leaves.length];
      const lobes = i % 3 === 0 ? 3 : 2;
      for (let k = 0; k < lobes; k++) {
        const r = t.r * (k === 0 ? 1 : 0.72);
        const angle = (i * 1.7 + k * 2.4) % (Math.PI * 2);
        const lobe = new THREE.Mesh(ball, material);
        lobe.scale.set(r, r * 0.92, r);
        lobe.position.set(k === 0 ? 0 : Math.cos(angle) * t.r * 0.55, height + t.r * (k === 0 ? 0.85 : 0.6), k === 0 ? 0 : Math.sin(angle) * t.r * 0.55);
        lobe.castShadow = lobe.receiveShadow = true;
        tree.add(lobe);
      }
      tree.position.set(t.x, 0, -t.y);
      tree.userData.tree = true;
      group.add(tree);
    });
  }
}

/** Lawn green as the grass texture averages out, which the blades standing on it take. */
const GRASS = "#78874f";
const PAVEMENT = 2;
const ROAD = 6;

/**
 * The ground in full: grass, gravel and paving with their own textures,
 * planting on the plot, and a street past the front of it.
 */
function layOut(group: THREE.Group, model: HouseModel, opts: BuildOptions, textures: TextureCache, surfaced: (id: SurfaceId, tint: string) => Finish | null) {
  const o = model.outside!;
  const [cx, cy] = [(o.minX + o.maxX) / 2, (o.minY + o.maxY) / 2];
  const plain = (color: string) => new THREE.MeshStandardMaterial({ color, roughness: 0.95 });
  const finish = (id: SurfaceId, color: string): Finish => surfaced(id, "#ffffff") ?? { material: plain(color), size: null };
  const paved = (tint: string) => {
    const map = textures.floor("paving");
    return weathered(new THREE.MeshStandardMaterial({ color: map ? tint : SITE_THEME.paving, map, roughness: 0.9 }), 0.12, 1.4);
  };
  const slab = (shapes: MultiPolygon, height: number, of: Finish, y: number) => {
    const mesh = extrude(shapes, height, of.material, y);
    if (of.size && mesh instanceof THREE.Mesh) worldUVs(mesh.geometry, new THREE.Matrix4(), of.size);
    group.add(mesh);
  };

  const cover: Record<Ground, Finish> | null = opts.landscape ? { lawn: finish("lawn", GRASS), gravel: finish("gravel", GROUND.gravel), paving: { material: paved("#d8d2c6"), size: null } } : null;
  const under = cover?.[opts.ground] ?? { material: plain("#dcd8cf"), size: null };
  for (const [kind, f] of Object.entries(cover ?? {})) if (kind !== opts.ground) f.material.dispose();
  const fields = model.site && fieldsRound(model.site);
  if (fields && cover && opts.ground === "lawn" && under.size) fielded(under.material, fields);
  const ground = new THREE.Mesh(groundShape(FIELD_RADIUS, cx, cy, model), under.material);
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(cx, -0.02, -cy);
  ground.updateMatrix();
  if (under.size) worldUVs(ground.geometry, ground.matrix, under.size);
  else if (cover) worldUVs(ground.geometry, ground.matrix, [1, 1]);
  ground.receiveShadow = true;
  ground.raycast = () => {};
  group.add(ground);
  if (!model.site) {
    const apron = new THREE.Mesh(groundShape([o.maxX - o.minX + 2.4, o.maxY - o.minY + 2.4], cx, cy, model), plain(SITE_THEME.paving));
    apron.rotation.x = -Math.PI / 2;
    apron.position.set(cx, -0.01, -cy);
    apron.receiveShadow = true;
    group.add(apron);
    return;
  }

  const { site } = model;
  const paving: Finish = { material: paved("#cfc6b6"), size: null };
  slab(site.apron, 0.01, finish("gravel", SITE_THEME.gravel), -0.005);
  slab(site.terrace, 0.03, paving, 0);
  slab(site.path, 0.03, paving, 0);

  // The street: a pavement with its kerb along the front of the plot, then the road.
  // Laid out in the plot's own directions, then turned to lie as the plot does.
  const { lay } = site;
  const front = OPPOSITE_SIDE[lay.rear];
  const along = front === "north" || front === "south";
  const edge = front === "north" ? lay.plot.maxY : front === "south" ? lay.plot.minY : front === "east" ? lay.plot.maxX : lay.plot.minX;
  const out = front === "north" || front === "east" ? 1 : -1;
  const band = (from: number, to: number): MultiPolygon => {
    const [a, b] = [edge + out * from, edge + out * to].sort((p, q) => p - q);
    return [shapeOnPlan(lay, along ? { minX: cx - STREET, maxX: cx + STREET, minY: a, maxY: b } : { minX: a, maxX: b, minY: cy - STREET, maxY: cy + STREET })];
  };
  const kerb = finish("concrete", "#b4b0a6");
  const tarmac = finish("asphalt", "#5b5c5d");
  const slabs: Finish = { material: paved("#b9b5ac"), size: null };
  slab(band(0.05, PAVEMENT), 0.05, slabs, -0.02);
  slab(band(PAVEMENT, PAVEMENT + 0.14), 0.056, kerb, -0.02);
  slab(band(PAVEMENT + 0.14, PAVEMENT + 0.14 + ROAD), 0.012, tarmac, -0.02);
  slab(band(PAVEMENT + 0.14 + ROAD, PAVEMENT + 0.28 + ROAD), 0.056, kerb, -0.02);
  slab(band(PAVEMENT + 0.28 + ROAD, PAVEMENT * 2 + 0.28 + ROAD), 0.05, slabs, -0.02);

  const inStreet = (x: number, y: number) => {
    const p = toPlot(lay, { x, y });
    const from = ((along ? p.y : p.x) - edge) * out;
    return from > -1.5 && from < PAVEMENT * 2 + ROAD + 2;
  };
  const planting = textures.planting();
  group.add(planting.hedges(site.hedges, 1.1, opts.moving), planting.beyond(site, fields ?? fieldsRound(site), inStreet));
  if (opts.ground === "lawn") {
    const beds = planting.beds(site, standing(model), opts.moving);
    group.add(planting.flowerbeds());
    const grass = planting.grass(beds.length ? site.lawn.flatMap((l) => difference(l, beds)) : site.lawn, GRASS, opts.moving);
    if (grass) group.add(grass);
  }
  const trees = site.trees.map((t, i) => planting.tree(i, t));
  if (trees.length) group.add(...trees, ...planting.stand(trees));
}

/** What stands on the ground, by its footprint: beds keep clear of extensions, porches and the like. */
function standing(model: HouseModel): Rect[] {
  const rects = model.boxes
    .filter((b) => b.z0 < 0.6 && b.kind !== "furniture" && b.kind !== "slab")
    .map((b) => {
      const [c, s] = [Math.abs(Math.cos(b.angle)), Math.abs(Math.sin(b.angle))];
      const [w, h] = [(b.length * c + b.depth * s) / 2, (b.length * s + b.depth * c) / 2];
      return { minX: b.center.x - w, maxX: b.center.x + w, minY: b.center.y - h, maxY: b.center.y + h };
    });
  return [...rects, ...thingRects(model.things ?? []), ...(model.ceilings ?? []).map((c) => c.rect)];
}

/**
 * Window glass from outside by day: dark, since rooms are dimmer than the
 * sky, and a mirror where it's seen at a slant, however see-through it is
 * straight on.
 */
function daylitGlass(): THREE.Material {
  const material = new THREE.MeshPhysicalMaterial({ color: "#0c1215", transparent: true, opacity: 0.8, roughness: 0.012, metalness: 0, reflectivity: 0.8, envMapIntensity: 3.2, depthWrite: false });
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <opaque_fragment>",
      `float slant = pow(1.0 - clamp(dot(normalize(vNormal), normalize(vViewPosition)), 0.0, 1.0), 3.0);
diffuseColor.a = mix(diffuseColor.a, 0.97, slant);
// What's mirrored: sky above, and the dark, uneven line of trees and roofs over the way below it.
vec3 mirrored = inverseTransformDirection(reflect(-normalize(vViewPosition), normalize(vNormal)), viewMatrix);
float turn = atan(mirrored.z, mirrored.x);
float skyline = 0.035 + 0.02 * sin(turn * 11.0) + 0.012 * sin(turn * 27.0 + 1.0) + 0.006 * sin(turn * 71.0) + 0.003 * sin(turn * 190.0);
float sky = mix(0.12, 2.8, smoothstep(skyline - 0.012, skyline + 0.012, mirrored.y));
// Reflections are laid over the glass whole, not thinned by how clear it is.
outgoingLight += totalSpecular * (sky / diffuseColor.a - 1.0);
#include <opaque_fragment>`,
    );
  };
  material.customProgramCacheKey = () => "daylit-glass";
  return material;
}

/** A pane's six faces: the outward one as it looks from the garden, the inward one clear. A bay's is seen from outside all round. */
function glassFaces(box: Box, inner: THREE.Material, outer: THREE.Material): THREE.Material | THREE.Material[] {
  if (inner === outer) return inner;
  // Outside walls run counterclockwise, so out is the box's +z.
  return box.taper ? [outer, outer, outer, outer, outer, inner] : [inner, inner, inner, inner, outer, inner];
}

/** A panel's dark blue cells and the fine lines between them. */
function solarCells(): THREE.Texture | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [192, 320];
  const g = canvas.getContext("2d");
  if (!g) return null;
  g.fillStyle = "#8d98a8";
  g.fillRect(0, 0, 192, 320);
  for (let x = 0; x < 6; x++)
    for (let y = 0; y < 10; y++) {
      g.fillStyle = (x + y) % 2 ? "#16223c" : "#1a2846";
      g.fillRect(x * 32 + 1, y * 32 + 1, 30, 30);
    }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/**
 * A piece of a window that isn't square, in a box's own frame: the wall
 * round it, its frame or its glass, with its faces grouped as a box's are,
 * +z out and −z in and the rest the sides.
 */
function cutGeometry(box: Box, { shape, part, lap = 0 }: NonNullable<Box["cut"]>): THREE.BufferGeometry {
  const [a, b] = [box.length / 2, box.height / 2];
  const ring = (inset: number) => windowOutline(shape, -a + inset, a - inset, -b + (lap ? 0 : inset), b - (lap ? 0 : inset)).map((p) => new THREE.Vector2(p.s, p.z));
  let outline: THREE.Shape;
  if (part === "around") {
    const hole = ring(lap);
    if (shape === "arched") {
      // The head alone: under the arch the opening is the full width.
      outline = new THREE.Shape([new THREE.Vector2(-a, -b), hole[0], ...hole.slice(2).reverse(), hole[1], new THREE.Vector2(a, -b), new THREE.Vector2(a, b), new THREE.Vector2(-a, b)]);
    } else {
      outline = new THREE.Shape([new THREE.Vector2(-a, -b), new THREE.Vector2(a, -b), new THREE.Vector2(a, b), new THREE.Vector2(-a, b)]);
      outline.holes.push(new THREE.Path(hole.map((p) => p.multiplyScalar(0.998))));
    }
  } else {
    outline = new THREE.Shape(ring(0));
    if (part === "ring") outline.holes.push(new THREE.Path(ring(0.06)));
  }
  const geometry = new THREE.ExtrudeGeometry(outline, { depth: box.depth, bevelEnabled: false }).translate(0, 0, -box.depth / 2);
  const { normal } = geometry.attributes;
  geometry.clearGroups();
  // Three corners at a time: runs of faces that look the same way share a group.
  const faceOf = (i: number) => (normal.getZ(i) > 0.5 ? 4 : normal.getZ(i) < -0.5 ? 5 : 0);
  for (let i = 0, from = 0; i < normal.count; i += 3) {
    if (i + 3 < normal.count && faceOf(i + 3) === faceOf(i)) continue;
    geometry.addGroup(from, i + 3 - from, faceOf(i));
    from = i + 3;
  }
  return geometry;
}

/** A lever handle on each side of a door leaf, at the edge away from its hinge (a leaf's box starts at the hinge). */
function addHandles(leaf: THREE.Mesh, box: Box, model: HouseModel, material: THREE.Material) {
  if (box.height < 1.8 || box.length < 0.5 || !model.floors.length) return;
  // Inside doors have a tall panel over a short one, framed by raised rails.
  if (!Array.isArray(leaf.material) && box.wallId && !model.externalWallIds?.has(box.wallId)) {
    const [w, h] = [box.length, box.height];
    const rail = 0.11;
    const bars: Array<[number, number, number, number]> = [
      [-w / 2, -w / 2 + rail, 0, h],
      [w / 2 - rail, w / 2, 0, h],
      [-w / 2 + rail, w / 2 - rail, 0, 0.2],
      [-w / 2 + rail, w / 2 - rail, 0.82, 0.96],
      [-w / 2 + rail, w / 2 - rail, h - rail, h],
    ];
    const raised = mergeGeometries([-1, 1].flatMap((side) => bars.map(([x0, x1, y0, y1]) => new THREE.BoxGeometry(x1 - x0, y1 - y0, 0.01).translate((x0 + x1) / 2, (y0 + y1) / 2 - h / 2, side * (box.depth / 2 + 0.004)))));
    const rails = new THREE.Mesh(raised, leaf.material);
    rails.castShadow = rails.receiveShadow = true;
    leaf.add(rails);
  }
  const y = 1 - box.height / 2;
  const handles = [-1, 1].flatMap((side) => {
    const z = side * (box.depth / 2);
    return [
      new THREE.BoxGeometry(0.12, 0.016, 0.016).translate(box.length / 2 - 0.12, y, z + side * 0.045),
      new THREE.CylinderGeometry(0.025, 0.025, 0.008, 20).rotateX(Math.PI / 2).translate(box.length / 2 - 0.07, y, z + side * 0.004),
      new THREE.BoxGeometry(0.016, 0.016, 0.045).translate(box.length / 2 - 0.07, y, z + side * 0.0225),
    ];
  });
  leaf.add(new THREE.Mesh(mergeGeometries(handles), material));
}

/** A rail round a stairwell: a handrail on thin uprights, with a post at each end. */
function railGeometry(box: Box): THREE.BufferGeometry {
  const along = box.length >= box.depth;
  const run = along ? box.length : box.depth;
  const part = (at: number, width: number, z0: number, z1: number, thick: number) =>
    new THREE.BoxGeometry(along ? width : thick, z1 - z0, along ? thick : width).translate(along ? at : 0, (z0 + z1) / 2 - box.height / 2, along ? 0 : at);
  const bays = Math.max(1, Math.round(run / 0.11));
  const uprights = Array.from({ length: bays - 1 }, (_, i) => part(-run / 2 + ((i + 1) * run) / bays, 0.014, 0.08, box.height - 0.04, 0.014));
  return mergeGeometries([
    part(0, run, box.height - 0.04, box.height, 0.05),
    part(0, run, 0.06, 0.08, 0.03),
    ...[-1, 1].map((end) => part(end * (run / 2 - 0.02), 0.04, 0, box.height - 0.04, 0.04)),
    ...uprights,
  ]);
}

/**
 * A floor or flat roof that isn't a rectangle, centred like the box round it:
 * its top and underside take the faces a box's do, and its edges a side's.
 */
function plateGeometry(box: Box, shape: PolygonWithHoles): THREE.BufferGeometry {
  const at = (p: { x: number; y: number }) => new THREE.Vector2(p.x - box.center.x, p.y - box.center.y);
  const outline = new THREE.Shape(shape.outer.map(at));
  outline.holes.push(...shape.holes.map((h) => new THREE.Path(h.map(at))));
  const made = new THREE.ExtrudeGeometry(outline, { depth: box.height, bevelEnabled: false });
  made.rotateX(-Math.PI / 2).translate(0, -box.height / 2, 0);
  const normal = made.attributes.normal;
  made.clearGroups();
  for (let i = 0; i < normal.count; i += 3) made.addGroup(i, 3, normal.getY(i) > 0.5 ? 2 : normal.getY(i) < -0.5 ? 3 : 0);
  return made;
}

function boxMesh(
  box: Box,
  m: {
    interior: THREE.Material;
    top: THREE.Material;
    exterior: Finish;
    paint: (colour: RoomPaint) => THREE.Material;
    frame: THREE.Material;
    glass: THREE.Material;
    /** The side of a window seen from outside. */
    outerGlass: THREE.Material;
    door: THREE.Material;
    /** Doors in an outside wall. */
    frontDoor: THREE.Material;
    garage: THREE.Material;
    seam: THREE.Material;
    outsideWalls?: ReadonlySet<string>;
    roof: Finish;
    /** What's seen from under it, where that isn't the same. */
    soffit: Finish | null;
    /** What's trodden on, and the painted wood under it. */
    stair: THREE.Material;
    riser: THREE.Material;
    deck: THREE.Material;
    pot: THREE.Material;
    pane: THREE.Material;
    timber: Finish;
    solar: THREE.Material;
    furniture: (tone: FurnitureTone, style?: InteriorStyle, own?: Pick<Box, "colour" | "roughness">) => THREE.Material;
  },
): THREE.Mesh {
  const geometry = box.shape ? plateGeometry(box, box.shape) : box.cut ? cutGeometry(box, box.cut) : box.kind === "stair_rail" ? railGeometry(box) : box.round !== undefined ? new THREE.CylinderGeometry(box.round / 2, 0.5, box.height, 28).scale(box.length, 1, box.depth) : new THREE.BoxGeometry(box.length, box.height, box.depth);
  if (box.taper) {
    const at = geometry.attributes.position;
    for (let i = 0; i < at.count; i++) if (at.getZ(i) > 0) at.setX(i, at.getX(i) - Math.sign(at.getX(i)) * box.taper);
    geometry.computeVertexNormals();
  }
  const exterior = m.exterior.material;
  /** The finish whose texture this box shows, so its UVs are laid for it. */
  let textured: Finish | null = null;
  let material: THREE.Material | THREE.Material[];
  if (box.kind === "wall" || box.kind === "lintel" || box.kind === "sill") {
    // Faces: +x, −x, +y, −y, +z, −z. Tops are drawn dark, as on the plan; the outside face takes the exterior finish.
    const faces: THREE.Material[] = [m.interior, m.interior, m.top, m.interior, m.interior, m.interior];
    if (box.paint?.[0]) faces[4] = m.paint(box.paint[0]);
    if (box.paint?.[1]) faces[5] = m.paint(box.paint[1]);
    if (box.outward) {
      const c = Math.cos(box.angle);
      const s = Math.sin(box.angle);
      const alongX = box.outward.x * c + box.outward.y * s;
      const alongZ = box.outward.x * s - box.outward.y * c;
      const face = Math.abs(alongZ) >= Math.abs(alongX) ? (alongZ > 0 ? 4 : 5) : alongX > 0 ? 0 : 1;
      faces[face] = exterior;
      // Reveals round windows and doors are the outside finish too, as built: the jambs, the head and the sill.
      if (face >= 4) faces[0] = faces[1] = exterior;
      if (box.kind === "lintel") faces[3] = exterior;
      if (box.kind === "sill") faces[2] = exterior;
      textured = m.exterior;
    }
    material = faces;
    // Ends buried in the wall they meet aren't drawn: they'd flicker against that wall's faces.
    if (box.buried) geometry.groups = geometry.groups.filter((g) => !((g.materialIndex === 1 && box.buried![0]) || (g.materialIndex === 0 && box.buried![1])));
  } else if (box.kind === "furniture") material = m.furniture(box.tone ?? "white", box.style, box);
  else if (box.kind === "cladding") {
    material = exterior;
    textured = m.exterior;
  } else if (box.kind === "trim") material = m.frame;
  else if (box.kind === "garage") material = m.garage;
  else if (box.kind === "seam") material = m.seam;
  else if (box.kind === "shutter") material = m.frontDoor;
  else if (box.kind === "deck") material = m.deck;
  else if (box.kind === "pot") material = m.pot;
  else if (box.kind === "pane") material = m.pane;
  else if (box.kind === "solar") material = [m.frame, m.frame, m.solar, m.frame, m.frame, m.frame];
  else if (box.kind === "skylight") material = m.outerGlass;
  else if (box.kind === "timber") {
    material = m.timber.material;
    textured = m.timber;
  }
  else if (box.kind === "parapet") {
    material = [exterior, exterior, m.top, exterior, exterior, exterior];
    textured = m.exterior;
  }
  // The floor between storeys shows as a band of the outside finish; its underside is the ceiling below.
  else if (box.kind === "slab") {
    material = [exterior, exterior, m.interior, m.interior, exterior, exterior];
    textured = m.exterior;
  }
  else if (box.kind === "stair") material = [m.riser, m.riser, m.stair, m.riser, m.riser, m.riser];
  else if (box.kind === "balustrade" || box.kind === "stair_rail") material = m.frame;
  else if (box.kind === "glass") material = glassFaces(box, m.glass, m.outerGlass);
  else if (box.kind === "frame") material = m.frame;
  else if (box.kind === "door") material = box.wallId && m.outsideWalls?.has(box.wallId) ? m.frontDoor : m.door;
  else {
    // The edge of a flat roof planted with grass is a trim, not turf.
    material = m.roof.edged ? [m.frame, m.frame, m.roof.material, m.frame, m.frame, m.frame] : m.soffit ? [m.roof.material, m.roof.material, m.roof.material, m.soffit.material, m.roof.material, m.roof.material] : m.roof.material;
    textured = m.roof;
  }
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(box.center.x, box.z0 + box.height / 2, -box.center.y);
  if (box.tilt) mesh.rotation.set(box.tilt, box.angle, 0, "YXZ");
  else mesh.rotation.y = box.angle;
  if (textured?.size) {
    mesh.updateMatrix();
    worldUVs(geometry, mesh.matrix, textured.size);
  }
  // Furniture's wood grain keeps its size, and runs along the piece.
  if (box.kind === "furniture" && box.tone === "wood") worldUVs(geometry, new THREE.Matrix4(), [1, 1]);
  // Up it, for an upright board or a tall cupboard.
  if (box.kind === "furniture" && box.tone === "wood" && box.height > 1) {
    const uv = geometry.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getY(i), uv.getX(i));
  }
  if (box.kind === "wall" || box.kind === "lintel" || box.kind === "sill" || box.kind === "slab" || box.kind === "cladding") mesh.userData.shell = true;
  mesh.castShadow = box.kind !== "glass" && box.kind !== "pane" && box.kind !== "skylight" && box.tone !== "glass" && !(box.kind === "door" && glazedDoor(box));
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * A pitched roof: the slopes and soffits in the roof finish, the fascias in
 * the window frames' colour. Faces sharing a plane come merged from
 * `roofSurfaces`; where faces of different planes run into each other the
 * higher shows, which makes the valleys.
 */
/** One timber or stone of the house's trimmings, gathered with the rest of its material. */
function addTrim(out: Details, t: Trim, { material, size }: Finish) {
  const matrix = new THREE.Matrix4().makeRotationY(t.angle);
  if (t.lean) matrix.multiply(new THREE.Matrix4().makeRotationZ(t.lean));
  matrix.setPosition(t.center.x, t.z0 + t.height / 2, -t.center.y);
  if (!t.round) return out.box(material, t.length, t.height, t.depth, matrix, size);
  // A turned baluster: slim at the neck, full below, on a square foot.
  const r = t.length / 2;
  const h = t.height;
  const g = new THREE.LatheGeometry([[r, 0], [r, 0.08], [r * 0.6, 0.12], [r, 0.34], [r * 0.5, 0.72], [r * 0.9, 0.9], [r * 0.9, 1]].map(([x, y]) => new THREE.Vector2(x, (y - 0.5) * h)), 10);
  if (size) worldUVs(g, matrix, size);
  out.add(material, g.applyMatrix4(matrix));
}

function roofMesh(pieces: readonly RoofPiece[], roof: Finish, trim: THREE.Material, wall: Finish, soffit: Finish | null = null): THREE.Group {
  const surfaces = roofSurfaces(pieces);
  const main: number[] = [];
  const mainUV: number[] = [];
  const edge: number[] = [];
  const gable: number[] = [];
  const under: number[] = [];
  const push = (out: number[], a: P3, b: P3, c: P3) => out.push(a.x, a.z, -a.y, b.x, b.z, -b.y, c.x, c.z, -c.y);
  /**
   * Roof UVs in metres ÷ tile size: across the slope along the eaves, and
   * up it by the distance climbed on the slope itself, so courses of slates
   * run level and keep their size however steep the roof.
   */
  const slopeUV = (a: number, b: number) => {
    const g = Math.hypot(a, b);
    const up = g > 1e-9 ? { x: a / g, y: b / g } : { x: 0, y: 1 };
    const stretch = Math.sqrt(1 + g * g);
    const [w, h] = roof.size ?? [1, 1];
    return (p: P3) => [(p.x * up.y - p.y * up.x) / w, ((p.x * up.x + p.y * up.y) * stretch) / h];
  };
  const pushMain = (uvOf: ((p: P3) => number[]) | null, a: P3, b: P3, c: P3) => {
    // No texture coordinates: it's the underside, which has its own material.
    if (!uvOf) return push(under, a, b, c);
    push(main, a, b, c);
    for (const p of [a, b, c]) mainUV.push(...uvOf(p));
  };
  /** Flat polygons as triangles facing up (or down), lifted onto z(x, y). */
  const fill = (polygons: MultiPolygon, z: (x: number, y: number) => number, up: boolean, uvOf: ((p: P3) => number[]) | null) => {
    for (const polygon of polygons) {
      const contour = polygon.outer.map((p) => new THREE.Vector2(p.x, p.y));
      const holes = polygon.holes.map((h) => h.map((p) => new THREE.Vector2(p.x, p.y)));
      const all = [...contour, ...holes.flat()];
      for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(contour, holes)) {
        const [a, b, c] = [all[i], all[j], all[k]].map((v) => ({ x: v.x, y: v.y, z: z(v.x, v.y) }));
        const ccw = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x) > 0;
        if (ccw === up) pushMain(uvOf, a, b, c);
        else pushMain(uvOf, a, c, b);
      }
    }
  };
  const flatUV = slopeUV(0, 0);
  for (const slope of surfaces.slopes) fill(slope.polygons, (x, y) => slope.a * x + slope.b * y + slope.c, true, slopeUV(slope.a, slope.b));
  for (const s of surfaces.soffits) fill(s.polygons, () => s.z, false, soffit ? null : flatUV);
  for (const s of surfaces.undersides) fill(s.polygons, (x, y) => s.a * x + s.b * y + s.c, false, soffit ? null : slopeUV(s.a, s.b));
  for (const [a, b, c] of surfaces.verges) push(edge, a, b, c);
  for (const [a, b, c] of surfaces.ends) pushMain(flatUV, a, b, c);
  for (const [a, b, c] of surfaces.gables) push(gable, a, b, c);
  for (const f of surfaces.fascias) {
    const [a0, b0, b1, a1] = [{ ...f.a, z: f.z0 }, { ...f.b, z: f.z0 }, { ...f.b, z: f.z1 }, { ...f.a, z: f.z1 }];
    push(edge, a0, b0, b1);
    push(edge, a0, b1, a1);
  }
  const group = new THREE.Group();
  for (const [positions, mat, size, uv] of [
    [main, roof.material, roof.size, mainUV],
    [edge, trim, null, null],
    [under, (soffit ?? roof).material, (soffit ?? roof).size, null],
    [gable, wall.material, wall.size, null],
  ] as const) {
    if (!positions.length) continue;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.computeVertexNormals();
    if (uv && size) geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    // Gable ends lay the wall finish as the walls do, so the courses carry on up into them.
    else if (size) worldUVs(geometry, new THREE.Matrix4(), size);
    const mesh = new THREE.Mesh(geometry, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}

/** Cuts a model off at a height for the cutaway: its materials are copied with a clipping plane (the renderer needs localClippingEnabled). */
function cutModel(object: THREE.Object3D, height: number) {
  const plane = new THREE.Plane(new THREE.Vector3(0, -1, 0), height);
  const copies = new Map<THREE.Material, THREE.Material>();
  const cut = (m: THREE.Material) => {
    let copy = copies.get(m);
    if (!copy) {
      copy = m.clone();
      // The copy is this scene's to free; its textures still belong to the shared model.
      copy.userData = { assetCopy: true };
      copy.clippingPlanes = [plane];
      copy.side = THREE.DoubleSide;
      copies.set(m, copy);
    }
    return copy;
  };
  object.traverse((o) => {
    if (o instanceof THREE.Mesh) o.material = Array.isArray(o.material) ? o.material.map(cut) : cut(o.material);
  });
}

export function clearGroup(group: THREE.Group, textures: TextureCache) {
  group.traverse((o) => {
    if (o instanceof THREE.InstancedMesh) o.dispose();
    if (o instanceof THREE.Mesh) {
      // Library models are shared by every scene: free only this scene's copies of their materials.
      if (!o.userData.sharedAsset) o.geometry.dispose();
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const mat of mats) {
        if (mat.userData.sharedAsset) continue;
        if (mat.userData.assetCopy) {
          mat.dispose();
          continue;
        }
        // Shared pattern textures are kept; cloned ones (floors) go with their material.
        const map = (mat as THREE.MeshStandardMaterial).map;
        if (map && !textures.owns(map)) map.dispose();
        mat.dispose();
      }
    }
    if (o instanceof CSS2DObject) o.element.remove();
  });
  group.clear();
}

/** Each scene's sky, and the light and reflections made from it. */
interface SceneSky {
  dome: SkyDome;
  key: string;
  light: THREE.WebGLRenderTarget | null;
}
const skies = new WeakMap<THREE.WebGLRenderer, Map<THREE.Scene, SceneSky>>();

/** Puts the sky for a light over a scene, and lights the scene from it. */
function hangSky(renderer: THREE.WebGLRenderer, scene: THREE.Scene, look: SkyLook, sun: THREE.Vector3) {
  let all = skies.get(renderer);
  if (!all) skies.set(renderer, (all = new Map()));
  let sky = all.get(scene);
  if (!sky) {
    all.set(scene, (sky = { dome: new SkyDome(), key: "", light: null }));
    scene.add(sky.dome.mesh);
  }
  const key = JSON.stringify([look, sun.toArray().map((v) => Math.round(v * 200))]);
  if (sky.key === key) return;
  sky.key = key;
  const old = sky.light;
  // The light is a paler sky than the one on show, as a camera set for shade would see it: white walls stay white out of the sun.
  const pale = new THREE.Color(look.zenith);
  pale.lerp(new THREE.Color().setScalar(pale.r * 0.3 + pale.g * 0.59 + pale.b * 0.11), 0.62);
  sky.dome.set({ ...look, zenith: `#${pale.getHexString()}` }, sun);
  try {
    sky.light = sky.dome.environment(renderer);
  } catch {
    sky.light = null;
  }
  sky.dome.set(look, sun);
  scene.environment = sky.light?.texture ?? null;
  old?.dispose();
}

/** Frees a scene's sky, when the scene goes. */
export function disposeSky(renderer: THREE.WebGLRenderer, scene: THREE.Scene) {
  const sky = skies.get(renderer)?.get(scene);
  sky?.light?.dispose();
  sky?.dome.dispose();
  skies.get(renderer)?.delete(scene);
}

/** Whether WebGL runs in software (SwiftShader, llvmpipe and the like), with no graphics card behind it. */
export function softwareRenderer(renderer: THREE.WebGLRenderer): boolean {
  try {
    const gl = renderer.getContext();
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? "");
    return /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name);
  } catch {
    return false;
  }
}

/** Frees every sky a renderer drew, when it goes. */
export function disposeEnvironments(renderer: THREE.WebGLRenderer) {
  for (const scene of [...(skies.get(renderer)?.keys() ?? [])]) disposeSky(renderer, scene);
}

/** The full-detail light for each time of day: the sky, how strongly it fills the shadows, and the sun. */
const DAYLIGHT: Record<Lighting, { look: SkyLook; fill: number; sun: string; sunPower: number; haze: [number, number]; exposure: number }> = {
  morning: {
    look: { zenith: "#5d8fc4", horizon: "#e8d6bd", trees: "#46563f", ground: "#7d8066", sun: "#ffc98a", cloud: 0.4, cloudColour: "#fff1e2", glow: 1, power: 1 },
    fill: 0.8, sun: "#ffcf9a", sunPower: 3.6, haze: [60, 370], exposure: 1.05,
  },
  midday: {
    look: { zenith: "#3f7cc0", horizon: "#cfe0ec", trees: "#4c6046", ground: "#808a68", sun: "#fff1d6", cloud: 0.42, cloudColour: "#ffffff", glow: 0.8, power: 1 },
    fill: 0.85, sun: "#fff0da", sunPower: 4, haze: [80, 370], exposure: 1,
  },
  evening: {
    look: {
      zenith: "#3f5c97", horizon: "#ffb27c", away: { horizon: "#a9a6c6", cloud: "#a79bb8" },
      trees: "#3f4740", ground: "#6b675a", sun: "#ffb46e", cloud: 0.45, cloudColour: "#f7b7a0", glow: 1.1, power: 1,
    },
    fill: 1.15, sun: "#ffcda0", sunPower: 5.2, haze: [60, 370], exposure: 1.22,
  },
  night: {
    look: { zenith: "#1b2539", horizon: "#4d5a72", trees: "#161c22", ground: "#22272c", sun: "#b9c6dc", cloud: 0.4, cloudColour: "#434d62", glow: 0.15, power: 1 },
    fill: 1.5, sun: "#b4c3dc", sunPower: 0.7, haze: [40, 360], exposure: 1.35,
  },
};
/** How bright each room's lamp is after dark. */
export const ROOM_LAMP = 7;

/** Under cloud everything is lit from the whole sky, softly. */
const covered = (look: SkyLook, night: boolean): SkyLook =>
  night ? { ...look, cloud: 1, cloudColour: "#1b2130", glow: 0 } : { ...look, away: undefined, zenith: "#a9b4be", horizon: "#d5d9db", cloud: 1, cloudColour: "#cfd4d8", glow: 0.12, sun: "#ffffff" };

export function applyLighting(target: LightTarget, model: HouseModel | null, state: LightOptions, textures: TextureCache) {
  const preset = LIGHTS[state.lighting];
  const overcast = state.sky === "overcast";
  target.hemi.color.set(preset.sky);
  target.hemi.groundColor.set(preset.ground);
  target.hemi.intensity = preset.hemi * (overcast ? 1.25 : 1);
  target.sun.color.set(preset.sun);
  target.sun.intensity = preset.sunPower * (overcast ? 0.35 : 1);
  target.sun.castShadow = state.shadows && !overcast;
  const background = new THREE.Color(overcast ? "#d9dcdf" : preset.background);
  if (overcast && state.lighting === "night") background.set("#1a1d24");
  target.scene.background = (state.lighting === "evening" && !overcast && duskBackground()) || background;
  target.scene.fog = new THREE.Fog(background, 45, 140);
  target.renderer.toneMappingExposure = state.lighting === "night" ? 0.9 : 1.05;

  const o = model?.outside;
  const c = o ? { x: (o.minX + o.maxX) / 2, y: (o.minY + o.maxY) / 2 } : { x: 0, y: 0 };
  const size = o ? Math.max(o.maxX - o.minX, o.maxY - o.minY) : 10;
  const az = THREE.MathUtils.degToRad(preset.azimuth + state.sunAzimuth + (state.north ?? 0));
  const el = THREE.MathUtils.degToRad(preset.elevation);
  const r = size * 2.5 + 10;
  // Azimuth clockwise from north: up the plan (+y in plan, −z in three) turned by the site's north.
  target.sun.position.set(c.x + Math.sin(az) * Math.cos(el) * r, Math.sin(el) * r, -(c.y + Math.cos(az) * Math.cos(el) * r));
  target.sun.target.position.set(c.x, 0, -c.y);
  if (textures.detail) {
    const day = DAYLIGHT[state.lighting];
    const look = overcast ? covered(day.look, state.lighting === "night") : day.look;
    hangSky(target.renderer, target.scene, look, target.sun.position.clone().sub(target.sun.target.position));
    // Shadows are filled by the sky itself; the hemisphere adds only what bounces off the ground.
    target.scene.environmentIntensity = day.fill * (overcast ? 1.15 : 1);
    target.hemi.intensity = state.lighting === "night" ? 0.12 : 0.6;
    target.hemi.color.set(day.sun).lerp(new THREE.Color("#ffffff"), 0.6);
    target.sun.color.set(day.sun);
    target.sun.intensity = day.sunPower * (overcast ? 0.18 : 1);
    target.scene.background = null;
    target.scene.fog = new THREE.Fog(new THREE.Color(look.trees).lerp(new THREE.Color(look.horizon).lerp(new THREE.Color(look.away?.horizon ?? look.horizon), 0.5), 0.55), ...day.haze);
    target.renderer.toneMappingExposure = day.exposure;
  }
  const cam = target.sun.shadow.camera;
  const half = size * 0.9 + 8;
  cam.left = cam.bottom = -half;
  cam.right = cam.top = half;
  cam.near = 1;
  cam.far = r * 2.5;
  cam.updateProjectionMatrix();

  // Once it's getting dark, rooms glow with a warm light each. Every light is worked out again for every
  // pixel, so without a graphics card they wait for night, when there's nothing else to see by.
  clearGroup(target.nightLights, textures);
  if ((state.lighting === "night" || (state.lighting === "evening" && textures.detail)) && model) {
    for (const floor of model.floors) {
      if (floor.area < 3) continue;
      const lamp = new THREE.PointLight("#ffcf8a", textures.detail ? (state.lighting === "evening" ? ROOM_LAMP * 1.9 : ROOM_LAMP) : 4, 7, 1.6);
      lamp.position.set(floor.label.x, (floor.z ?? 0) + 2.1, -floor.label.y);
      target.nightLights.add(lamp);
    }
    while (textures.detail && target.nightLights.children.length % LAMP_LOT) target.nightLights.add(new THREE.PointLight("#000000", 0, 1));
  }
}
