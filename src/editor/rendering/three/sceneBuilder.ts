import * as THREE from "three";
import { CSS2DObject } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import { COLOR } from "@/design/tokens";
import type { MultiPolygon } from "@/domain/geometry/polygons";
import { PAINT_SWATCH } from "@/domain/interior/paint";
import type { RoomPaint } from "@/domain/plan/types";
import { lightFacing, sectionRoofFinish } from "@/domain/exterior/catalog";
import { takesWallColour } from "@/domain/project/exterior";
import { DOOR_COLOUR, EXTERIOR, FRAMES, ROOF, WALL_COLOUR } from "./exteriorPalette";
import type { Appearance, InteriorStyle } from "@/domain/project/schema";
import { MATERIAL_FILL, PLAN_THEME, SITE_THEME } from "../konva/theme";
import { FINISH_TONE, finishTile, roomFinish, type FinishId, type OutdoorId } from "../scene/finishes";
import { finishCanvas } from "../scene/paintFinish";
import type { FurnitureTone } from "./furnitureModel";
import { modelFurnitureColour } from "../scene/style";
import type { FurnitureModels } from "./furnitureAssets";
import type { Box, HouseModel } from "./houseModel";
import { makeSurface, worldUVs, type Surface, type SurfaceId } from "./materialTextures";
import { makeFloor, woodTexture, type FloorSurface } from "./interiorTextures";
import { roofSurfaces, type P3, type RoofPiece } from "./roofModel";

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
};
/** Facings whose surface is a near-white texture the wall colour tints; the rest carry their own colours. */
const TINTED_SURFACE = new Set<SurfaceId>(["painted_brick", "render", "weatherboard", "membrane"]);
const ROOF_SURFACE: Partial<Record<Appearance["roof"], SurfaceId>> = { slate: "slate", tile: "clay_tile", zinc: "zinc", membrane: "membrane", shingle: "shingle" };

/** A material and, when it's textured, the tile size its UVs are laid at. */
interface Finish {
  material: THREE.Material;
  size: [number, number] | null;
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
    this.floors.clear();
  }
}

/** Muted, so the house stays the subject. */
const GROUND: Record<Ground, string> = { lawn: "#a9b48f", gravel: "#cfc7b6", paving: "#d9d1c3" };
/** Ground radius, m. It fades into the sky from about halfway out, so there's no horizon line. */
const GROUND_RADIUS = 60;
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
};

const LIGHTS: Record<Lighting, { azimuth: number; elevation: number; sun: string; sunPower: number; sky: string; ground: string; hemi: number; background: string }> = {
  morning: { azimuth: 100, elevation: 20, sun: "#ffdcb0", sunPower: 2.3, sky: "#d6e4f1", ground: "#c9bea9", hemi: 1.15, background: "#dfe8ee" },
  midday: { azimuth: 160, elevation: 58, sun: "#fff4e3", sunPower: 2.8, sky: "#d8e6f2", ground: "#bfb39c", hemi: 1.1, background: COLOR.sky },
  evening: { azimuth: 250, elevation: 12, sun: "#ffbf8c", sunPower: 2, sky: "#ecd9ca", ground: "#bba98f", hemi: 1, background: "#efdccd" },
  night: { azimuth: 210, elevation: 40, sun: "#9fb4d8", sunPower: 0.35, sky: "#2a3550", ground: "#141821", hemi: 0.35, background: "#1c2230" },
};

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
    return { material, size: surface.size };
  };
  // A facing: brick, timber and stone show their own colours; painted finishes take the chosen wall colour.
  const facings = new Map<string, Finish>();
  const facing = (finish: Appearance["exterior"], colour: Appearance["wallColour"]): Finish => {
    const key = `${finish}/${colour ?? ""}`;
    let made = facings.get(key);
    if (!made) {
      const tint = colour && takesWallColour(finish) ? WALL_COLOUR[colour] : EXTERIOR[finish];
      made = surfaced(FACING_SURFACE[finish], tint) ?? { material: std(tint), size: null };
      facings.set(key, made);
    }
    return made;
  };
  const house = facing(appearance.exterior, appearance.wallColour);
  const light = facing(lightFacing(appearance.exterior), appearance.wallColour);
  const frame = std(FRAMES[appearance.frames], { roughness: 0.45 });
  // Glass: dark and reflective from outside, as windows look by day; the sky shows in it from the environment.
  const glass = textures.detail
    ? new THREE.MeshPhysicalMaterial({ color: "#7f97a6", transparent: true, opacity: 0.45, roughness: 0.04, metalness: 0, reflectivity: 0.6, envMapIntensity: 1.6, depthWrite: false })
    : new THREE.MeshStandardMaterial({ color: "#8fa9b8", transparent: true, opacity: 0.4, roughness: 0.05, metalness: 0.2, depthWrite: false });
  // Marked so the view from inside can clear its tint; a shower's or a car's glass is its own.
  glass.userData.windowGlass = true;
  const clearGlass = std("#cfdde2", { transparent: true, opacity: 0.22, roughness: 0.05, depthWrite: false });
  const door = std("#f1eee7", { roughness: 0.5 });
  const handle = std("#a9a59d", { roughness: 0.32, metalness: 0.85 });
  const garage = std("#efede7", { roughness: 0.7 });
  const seam = std("#77736b", { roughness: 0.9 });
  const frontDoor = std(DOOR_COLOUR[appearance.doorColour ?? "white"], { roughness: 0.55 });
  const coverings = new Map<Appearance["roof"], Finish>();
  const covering = (finish: Appearance["roof"]): Finish => {
    let made = coverings.get(finish);
    if (!made) coverings.set(finish, (made = surfaced(ROOF_SURFACE[finish], ROOF[finish]) ?? { material: std(ROOF[finish], { roughness: 0.75, metalness: finish === "zinc" ? 0.4 : 0 }), size: null }));
    return made;
  };
  const roofFinish = covering(appearance.roof);
  /** What covers a piece of roof: a wing's or extension's own, where it has one. */
  const coveringOf = (r: Pick<RoofPiece, "form" | "roofFinish">) => (r.form ? covering(sectionRoofFinish(r.form, r.roofFinish, appearance.roof)) : roofFinish);
  const stair = std("#c9ab84", { roughness: 0.8 });
  const deck = std(SITE_THEME.paving, { roughness: 0.9 });
  const pot = std("#a45f45", { roughness: 0.8 });

  const paints = new Map<RoomPaint, THREE.Material>();
  const paint = (colour: RoomPaint) => {
    if (!paints.has(colour)) paints.set(colour, std(PAINT_SWATCH[colour].shade, behind));
    return paints.get(colour)!;
  };

  const furniture = new Map<string, THREE.Material>();
  const furnitureMaterial = (tone: FurnitureTone, roomStyle?: InteriorStyle) => {
    const style = roomStyle ?? appearance.interiorStyle;
    const key = `${style ?? ""}/${tone}`;
    if (!furniture.has(key)) {
      const { color, roughness } = FURNITURE[tone];
      // Woods, fabrics and bedding follow the interior style, the room's own where it has one.
      const map = tone === "wood" ? textures.keep("inside:wood", woodTexture) : null;
      furniture.set(key, tone === "glass" ? clearGlass : std(modelFurnitureColour(style, tone) ?? color, { roughness, ...(map ? { map } : {}) }));
    }
    return furniture.get(key)!;
  };
  // Furniture from the asset library where its model has loaded; the rest stays boxes.
  const modelled = new Set<string>();
  for (const { item, z, cap, style } of models ? (model.furniture ?? []) : []) {
    const object = models!.instance(item, style ?? appearance.interiorStyle);
    if (!object) continue;
    object.position.y = z;
    if (Number.isFinite(cap)) cutModel(object, z + cap);
    group.add(object);
    modelled.add(item.id);
  }
  for (const box of model.boxes) {
    if (box.furnitureId && modelled.has(box.furnitureId)) continue;
    // Of the cladding, only a dormer's and a bay's may have no finish of its own.
    const own = box.finish ? facing(box.finish.exterior, box.finish.colour) : box.kind === "cladding" ? light : null;
    const mesh = boxMesh(box, { interior, top, exterior: own ?? house, paint, frame, glass, door, garage, seam, frontDoor, outsideWalls: model.externalWallIds, roof: coveringOf(box), stair, deck, pot, furniture: furnitureMaterial });
    if (box.kind === "door") addHandles(mesh, box, model, handle);
    // What a click on it picks: a porch, chimney or dormer, a door or window, or the outside wall it's part of.
    if (box.elementId) mesh.userData.elementId = box.elementId;
    else if (box.outward && box.wallId) mesh.userData.outsideWallId = box.wallId;
    if ((box.kind === "roof" && !box.openingId) || box.kind === "parapet") mesh.userData.roof = true;
    if (box.section) mesh.userData.section = box.section;
    if (box.openingId) mesh.userData.openingId = box.openingId;
    group.add(mesh);
  }
  // The house's roof as one, then each wing's and extension's own in its covering.
  const sections = new Map<string, RoofPiece[]>();
  for (const piece of model.roofs ?? []) {
    const key = piece.section?.id ?? "";
    sections.set(key, [...(sections.get(key) ?? []), piece]);
  }
  for (const pieces of sections.values()) {
    const { section, finish } = pieces[0];
    const mesh = roofMesh(pieces, coveringOf(pieces[0]), frame, finish ? facing(finish.exterior, finish.colour) : house);
    mesh.traverse((o) => Object.assign(o.userData, { roof: true, ...(section ? { section } : {}) }));
    group.add(mesh);
  }
  // Each porch's and dormer's roof on its own, so it can be picked and moved with the rest of it.
  const elementRoofs = new Map<string, RoofPiece[]>();
  for (const piece of model.elementRoofs ?? []) {
    const key = piece.elementId ?? "";
    elementRoofs.set(key, [...(elementRoofs.get(key) ?? []), piece]);
  }
  for (const [elementId, pieces] of elementRoofs) {
    const mesh = roofMesh(pieces, roofFinish, frame, light);
    if (elementId) mesh.traverse((o) => (o.userData.elementId = elementId));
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
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.y = floor.z ?? 0;
    mesh.receiveShadow = true;
    mesh.userData = { roomId: floor.roomId, baseColor: material.color.getHex() };
    floors.push(mesh);
    group.add(mesh);
  }

  // Site: ground, a paved apron, trees.
  if (model.outside) {
    const o = model.outside;
    const cx = (o.minX + o.maxX) / 2;
    const cy = (o.minY + o.maxY) / 2;
    const fade = textures.get("fade");
    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(GROUND_RADIUS, 96),
      std(opts.landscape ? GROUND[opts.ground] : "#e7e3db", fade ? { alphaMap: fade, transparent: true } : {}),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(cx, -0.02, -cy);
    ground.receiveShadow = true;
    // First among the see-through things, so glass seen against the ground keeps its tint.
    ground.renderOrder = -1;
    group.add(ground);
    if (!model.site) {
      const apron = new THREE.Mesh(new THREE.PlaneGeometry(o.maxX - o.minX + 2.4, o.maxY - o.minY + 2.4), std(SITE_THEME.paving));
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

/** A lever handle on each side of a door leaf, at the edge away from its hinge (a leaf's box starts at the hinge). */
function addHandles(leaf: THREE.Mesh, box: Box, model: HouseModel, material: THREE.Material) {
  if (box.height < 1.8 || box.length < 0.5 || !model.floors.length) return;
  for (const side of [-1, 1]) {
    const lever = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.016, 0.016), material);
    const rose = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.008, 20).rotateX(Math.PI / 2), material);
    const [y, z] = [1 - box.height / 2, side * (box.depth / 2)];
    lever.position.set(box.length / 2 - 0.12, y, z + side * 0.045);
    rose.position.set(box.length / 2 - 0.07, y, z + side * 0.004);
    const neck = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.016, 0.045), material);
    neck.position.set(box.length / 2 - 0.07, y, z + side * 0.0225);
    leaf.add(lever, rose, neck);
  }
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
    door: THREE.Material;
    /** Doors in an outside wall. */
    frontDoor: THREE.Material;
    garage: THREE.Material;
    seam: THREE.Material;
    outsideWalls?: ReadonlySet<string>;
    roof: Finish;
    stair: THREE.Material;
    deck: THREE.Material;
    pot: THREE.Material;
    furniture: (tone: FurnitureTone, style?: InteriorStyle) => THREE.Material;
  },
): THREE.Mesh {
  const geometry = new THREE.BoxGeometry(box.length, box.height, box.depth);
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
  } else if (box.kind === "furniture") material = m.furniture(box.tone ?? "white", box.style);
  else if (box.kind === "cladding") {
    material = exterior;
    textured = m.exterior;
  } else if (box.kind === "trim") material = m.frame;
  else if (box.kind === "garage") material = m.garage;
  else if (box.kind === "seam") material = m.seam;
  else if (box.kind === "shutter") material = m.frontDoor;
  else if (box.kind === "deck") material = m.deck;
  else if (box.kind === "pot") material = m.pot;
  else if (box.kind === "parapet") {
    material = [exterior, exterior, m.top, exterior, exterior, exterior];
    textured = m.exterior;
  }
  // The floor between storeys shows as a band of the outside finish; its underside is the ceiling below.
  else if (box.kind === "slab") {
    material = [exterior, exterior, m.interior, m.interior, exterior, exterior];
    textured = m.exterior;
  }
  else if (box.kind === "stair") material = m.stair;
  else if (box.kind === "balustrade") material = m.frame;
  else if (box.kind === "glass") material = m.glass;
  else if (box.kind === "frame") material = m.frame;
  else if (box.kind === "door") material = box.wallId && m.outsideWalls?.has(box.wallId) ? m.frontDoor : m.door;
  else {
    material = m.roof.material;
    textured = m.roof;
  }
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(box.center.x, box.z0 + box.height / 2, -box.center.y);
  mesh.rotation.y = box.angle;
  if (textured?.size) {
    mesh.updateMatrix();
    worldUVs(geometry, mesh.matrix, textured.size);
  }
  // Furniture's wood grain keeps its size, and runs along the piece.
  if (box.kind === "furniture" && box.tone === "wood") worldUVs(geometry, new THREE.Matrix4(), [1, 1]);
  mesh.castShadow = box.kind !== "glass" && box.tone !== "glass";
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * A pitched roof: the slopes and soffits in the roof finish, the fascias in
 * the window frames' colour. Faces sharing a plane come merged from
 * `roofSurfaces`; where faces of different planes run into each other the
 * higher shows, which makes the valleys.
 */
function roofMesh(pieces: readonly RoofPiece[], roof: Finish, trim: THREE.Material, wall: Finish): THREE.Group {
  const surfaces = roofSurfaces(pieces);
  const main: number[] = [];
  const mainUV: number[] = [];
  const edge: number[] = [];
  const gable: number[] = [];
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
  const pushMain = (uvOf: (p: P3) => number[], a: P3, b: P3, c: P3) => {
    push(main, a, b, c);
    for (const p of [a, b, c]) mainUV.push(...uvOf(p));
  };
  /** Flat polygons as triangles facing up (or down), lifted onto z(x, y). */
  const fill = (polygons: MultiPolygon, z: (x: number, y: number) => number, up: boolean, uvOf: (p: P3) => number[]) => {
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
  for (const soffit of surfaces.soffits) fill(soffit.polygons, () => soffit.z, false, flatUV);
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

/** Each renderer's sky reflections, one per light and sky, made once. */
const environments = new WeakMap<THREE.WebGLRenderer, Map<string, THREE.Texture>>();

/**
 * The sky as an environment map: what glass, zinc and every surface's sheen
 * reflect, and a soft fill light from all round. A gradient dome, bright at
 * the horizon, the ground's colour below, prefiltered once per look.
 */
function skyEnvironment(renderer: THREE.WebGLRenderer, key: string, sky: string, horizon: string, ground: string): THREE.Texture | null {
  let made = environments.get(renderer);
  if (!made) environments.set(renderer, (made = new Map()));
  const hit = made.get(key);
  if (hit) return hit;
  try {
    const dome = new THREE.SphereGeometry(10, 32, 16);
    const colours: number[] = [];
    const [top, middle, bottom] = [sky, horizon, ground].map((c) => new THREE.Color(c));
    const position = dome.attributes.position;
    const c = new THREE.Color();
    for (let i = 0; i < position.count; i++) {
      const y = position.getY(i) / 10;
      if (y >= 0) c.copy(middle).lerp(top, Math.pow(y, 0.6));
      else c.copy(middle).lerp(bottom, Math.min(1, -y * 4));
      colours.push(c.r, c.g, c.b);
    }
    dome.setAttribute("color", new THREE.Float32BufferAttribute(colours, 3));
    const scene = new THREE.Scene();
    const material = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide });
    scene.add(new THREE.Mesh(dome, material));
    const pmrem = new THREE.PMREMGenerator(renderer);
    // A smooth gradient needs little resolution, and a small map is quick to prefilter on software WebGL.
    const texture = pmrem.fromScene(scene, 0.02, 0.1, 100, { size: 64 }).texture;
    pmrem.dispose();
    dome.dispose();
    material.dispose();
    made.set(key, texture);
    return texture;
  } catch {
    return null;
  }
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

/** Frees a renderer's sky reflections, when it goes. */
export function disposeEnvironments(renderer: THREE.WebGLRenderer) {
  for (const texture of environments.get(renderer)?.values() ?? []) texture.dispose();
  environments.delete(renderer);
}

export function applyLighting(target: LightTarget, model: HouseModel | null, state: LightOptions, textures: TextureCache) {
  const preset = LIGHTS[state.lighting];
  const overcast = state.sky === "overcast";
  const horizon = new THREE.Color(overcast ? "#d9dcdf" : preset.background).lerp(new THREE.Color("#ffffff"), state.lighting === "night" ? 0 : 0.3);
  target.scene.environment = !textures.detail ? null : skyEnvironment(target.renderer, `${state.lighting}/${state.sky}`, overcast ? "#c9ced3" : preset.sky, `#${horizon.getHexString()}`, preset.ground);
  target.scene.environmentIntensity = state.lighting === "night" ? 0.25 : overcast ? 0.7 : 0.55;
  target.hemi.color.set(preset.sky);
  target.hemi.groundColor.set(preset.ground);
  // The sky's environment fills in from all round now, so the hemisphere light gives a little less.
  target.hemi.intensity = preset.hemi * (overcast ? 1.25 : 1) * (target.scene.environment ? 0.75 : 1);
  target.sun.color.set(preset.sun);
  target.sun.intensity = preset.sunPower * (overcast ? 0.35 : 1);
  target.sun.castShadow = state.shadows && !overcast;
  const background = new THREE.Color(overcast ? "#d9dcdf" : preset.background);
  if (overcast && state.lighting === "night") background.set("#1a1d24");
  target.scene.background = background;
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
  const cam = target.sun.shadow.camera;
  const half = size * 0.9 + 8;
  cam.left = cam.bottom = -half;
  cam.right = cam.top = half;
  cam.near = 1;
  cam.far = r * 2.5;
  cam.updateProjectionMatrix();

  // At night, rooms glow with a warm light each.
  clearGroup(target.nightLights, textures);
  if (state.lighting === "night" && model) {
    for (const floor of model.floors) {
      if (floor.area < 3) continue;
      const lamp = new THREE.PointLight("#ffcf8a", 4, 7, 1.6);
      lamp.position.set(floor.label.x, (floor.z ?? 0) + 2.1, -floor.label.y);
      target.nightLights.add(lamp);
    }
  }
}
