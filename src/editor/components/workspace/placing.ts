import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import { applyCommand } from "@/domain/commands";
import { placeBalcony } from "@/domain/exterior/balcony";
import { ELEMENT_LIMITS, GROUND_KINDS, GROUND_LABEL, inRoof } from "@/domain/exterior/catalog";
import { deriveLevelGeometry } from "@/domain/geometry/derive";
import { LIMITS } from "@/domain/plan/defaults";
import type { ElementKind, GroundKind, Id, PlanDocument } from "@/domain/plan/types";
import { OPENING_SIZE, type OpeningSize, type PartKind } from "../../rendering/three/elementPlacement";
import { houseAxes, newExtensionWidth } from "../../rendering/three/extensionDrag";
import { endPartPreview, faceWalls3d, previewPart } from "../../rendering/three/registry";
import { editor, editorStores } from "../../state/editor";
import { outsideOf, outsideWall, type Facing, type OutsideWall } from "../../state/outside";
import { elementSpot } from "../inspector/ExteriorSection";
import { aim } from "../present/actions";
import { drawStore, setDrawing } from "./drawOnHouse";
import { addBalconyOutside, addExtensionOutside, addGroundOutside, addOpeningOutside, addStorey, checkPart, commitPart, dormerProblem } from "./outsideParts";

/**
 * Putting something new on the house in Outside. Picking it in the panel
 * lights up the walls that can take it, and a click on one puts it there; a
 * drag from the panel does the same in one go. Where the house can't take
 * it yet, it says why and offers what would help.
 */

/** What can be added outside: a door, window or feature, a whole extension, or something in the garden. */
export type AddKind = PartKind | GroundKind | "extension" | "glass_doors" | "glass_wall";

/** The doors and windows that can be added: which it is, and its size. */
const OPENINGS = {
  window: { opening: "window", size: OPENING_SIZE.window },
  door: { opening: "door", size: OPENING_SIZE.door },
  glass_doors: { opening: "door", size: { width: 3.6, height: 2.2, sill: 0 } },
  glass_wall: { opening: "window", size: { width: 4.6, height: 2.3, sill: 0.02, style: "panes" } },
} as const satisfies Partial<Record<AddKind, { opening: "window" | "door"; size: OpeningSize }>>;
const isOpening = (kind: AddKind): kind is keyof typeof OPENINGS => kind in OPENINGS;

export const ADD_NAME: Record<AddKind, string> = {
  extension: "extension",
  window: "window",
  door: "door",
  porch: "porch",
  chimney: "chimney",
  dormer: "dormer",
  solar: "solar panels",
  rooflight: "rooflight",
  glass_doors: "glass doors",
  glass_wall: "glass wall",
  balcony: "balcony",
  ...(Object.fromEntries(GROUND_KINDS.map((k) => [k, GROUND_LABEL[k].toLowerCase()])) as Record<GroundKind, string>),
};

const PLURAL: ReadonlySet<AddKind> = new Set(["gates", "solar", "glass_doors"]);
/** What's spoken of as several: "your gates go". */
export const isPlural = (kind: AddKind) => PLURAL.has(kind);
/** "a porch", "an extension", "gates". */
export const aNew = (kind: AddKind) => (PLURAL.has(kind) ? ADD_NAME[kind] : `${/^[aeiou]/.test(ADD_NAME[kind]) ? "an" : "a"} ${ADD_NAME[kind]}`);

export const isGardenKind = (kind: AddKind): kind is GroundKind => (GROUND_KINDS as readonly string[]).includes(kind);

/** Something that would let the house take it. */
export interface Fix {
  label: string;
  run: () => string | null;
}

export interface PlacingState {
  /** What's waiting to be put down. */
  placing: AddKind | null;
  /** The outside walls that can take it. Empty for the garden. */
  walls: Id[];
  /** The wall that was picked when it was asked for, which it goes on first if it can. */
  from: Id | null;
  /** Why it can't go where the pointer is. */
  problem: string | null;
  /** Why nothing can be put down at all, and what would help. */
  blocked: { kind: AddKind; why: string; fix: Fix | null } | null;
}

const NOTHING: PlacingState = { placing: null, walls: [], from: null, problem: null, blocked: null };

export const placingStore = createStore<PlacingState>(() => NOTHING);
export const usePlacing = () => useStore(placingStore);

/** The sides of the house in the order someone would look for a place for it. */
const SIDES: Record<Exclude<AddKind, GroundKind>, readonly Facing[]> = {
  extension: ["back", "left", "right", "front"],
  window: ["front", "back", "left", "right"],
  door: ["front", "back", "left", "right"],
  porch: ["front", "back", "left", "right"],
  chimney: ["left", "right", "back", "front"],
  dormer: ["front", "back", "left", "right"],
  solar: ["back", "left", "right", "front"],
  rooflight: ["back", "front", "left", "right"],
  glass_doors: ["back", "left", "right", "front"],
  glass_wall: ["back", "left", "right", "front"],
  balcony: ["back", "front", "left", "right"],
};

/** Whether a wall has room for one somewhere along it. */
function takes(plan: PlanDocument, kind: Exclude<AddKind, GroundKind>, wall: OutsideWall): boolean {
  const level = plan.levels.find((l) => l.id === wall.levelId)!;
  if (kind === "balcony") return typeof placeBalcony(plan, level, { walls: [[wall.wallId]] }, "try-") !== "string";
  if (kind === "extension") {
    const axis = houseAxes(level).get(wall.wallId);
    if (!axis) return false;
    const width = newExtensionWidth(axis);
    return applyCommand(plan, { type: "addExtension", extension: { wallId: wall.wallId, width, offset: (axis.length - width) / 2, roof: { form: "flat" } } }).ok;
  }
  if (isOpening(kind)) {
    const { opening, size } = OPENINGS[kind];
    const length = deriveLevelGeometry(level).axes.get(wall.wallId)?.length ?? 0;
    for (let offset = 0.1; offset + size.width <= length; offset += 0.3) if (!checkPart({ kind: "addOpening", opening, size, spot: { wallId: wall.wallId, offset } })) return true;
    return false;
  }
  const width = ELEMENT_LIMITS[kind].width.default;
  const offset = elementSpot(level, wall.wallId, kind, width);
  return offset !== null && !checkPart({ kind: "add", element: kind, width, spot: { wallId: wall.wallId, offset } });
}

/** The outside walls that can take one, the likeliest side first. */
export function wallsFor(kind: Exclude<AddKind, GroundKind>): Id[] {
  const plan = editor.current();
  const floors = outsideOf(plan);
  const on = kind !== "extension" && !isOpening(kind) && inRoof(kind) ? floors.slice(-1) : kind === "balcony" ? floors.slice(1) : isOpening(kind) ? floors : floors.slice(0, 1);
  const walls = on.flatMap((f) => f.walls);
  return SIDES[kind].flatMap((side) => walls.filter((w) => w.facing === side && takes(plan, kind, w))).map((w) => w.wallId);
}

/** What stands in the way of adding one anywhere, or null. */
function blockedBy(kind: AddKind): { why: string; fix: Fix | null } | null {
  if (kind === "balcony" && editor.current().levels.length < 2) {
    return { why: "A balcony goes upstairs, and this house has one storey.", fix: LIMITS.maxLevels > 1 ? { label: "Add a storey", run: addStorey } : null };
  }
  if (kind === "dormer" && dormerProblem()) {
    return {
      why: "A dormer sits in a sloping roof, and this one is flat.",
      fix: {
        label: "Make the roof slope",
        run: () => {
          editor.setExterior({ roofForm: "hipped" });
          return null;
        },
      },
    };
  }
  return null;
}

/** The outside wall picked, or the one what's picked is on. */
function pickedWall(): Id | null {
  const plan = editor.current();
  const s = editorStores.session.getState().selection;
  if (!s) return null;
  if (s.kind === "wall") return outsideWall(plan, s.id) ? s.id : null;
  if (s.kind === "element") return plan.levels.flatMap((l) => Object.values(l.elements ?? {})).find((e) => e.id === s.id)?.wallId ?? null;
  if (s.kind === "opening") {
    const id = plan.levels.flatMap((l) => Object.values(l.openings)).find((o) => o.id === s.id)?.wallId;
    return id && outsideWall(plan, id) ? id : null;
  }
  return null;
}

/** Picks something up to put down: lights up where it can go. Asked for again, it's put back. */
export function startPlacing(kind: AddKind) {
  if (placingStore.getState().placing === kind) return stopPlacing();
  if (drawStore.getState().drawing) setDrawing(false);
  const from = pickedWall();
  editor.select(null);
  const blocked = blockedBy(kind);
  if (blocked) return placingStore.setState({ ...NOTHING, blocked: { kind, ...blocked } });
  if (isGardenKind(kind)) {
    placingStore.setState({ ...NOTHING, placing: kind });
    // The ground is easiest to point at from above.
    if (editorStores.session.getState().view3d.camera !== "aerial") aim("aerial");
    return;
  }
  const walls = wallsFor(kind);
  if (!walls.length) {
    return placingStore.setState({ ...NOTHING, blocked: { kind, why: kind !== "extension" && !isOpening(kind) && inRoof(kind) ? `There's no clear roof slope left for ${aNew(kind)}. Move or remove something first.` : `No wall has room for ${aNew(kind)} at the moment.`, fix: null } });
  }
  const first = from && walls.includes(from) ? from : null;
  placingStore.setState({ ...NOTHING, placing: kind, walls, from: first });
  faceWalls3d(first ? [first] : walls);
}

export function stopPlacing() {
  endPartPreview();
  if (placingStore.getState() !== NOTHING) placingStore.setState(NOTHING, true);
}

/** Does what would help, then carries on with what was asked for. */
export function fixAndPlace() {
  const { blocked } = placingStore.getState();
  if (!blocked?.fix) return;
  const why = blocked.fix.run();
  placingStore.setState(NOTHING, true);
  if (why) return void editor.notify("info", why);
  startPlacing(blocked.kind);
}

const seen = (kind: AddKind, x: number, y: number) => (isOpening(kind) ? previewPart(OPENINGS[kind].opening, x, y, OPENINGS[kind].size) : previewPart(kind, x, y));

/** Shows it where the pointer is. */
export function placeOver(x: number, y: number) {
  const { placing, problem } = placingStore.getState();
  if (!placing) return;
  const why = seen(placing, x, y)?.problem ?? null;
  if (why !== problem) placingStore.setState({ problem: why });
}

/** Puts it down at this point of the page. Where it can't go it says why, and stays in hand. */
export function placeAt(x: number, y: number) {
  const kind = placingStore.getState().placing;
  if (!kind) return;
  const over = seen(kind, x, y);
  const why = !over
    ? isGardenKind(kind)
      ? "Click in the garden, on the ground."
      : "Click on one of the glowing walls."
    : (over.problem ??
      (over.ground
        ? commitPart({ kind: "addGround", ground: over.ground })
        : kind === "extension"
          ? commitPart({ kind: "addExtension", width: over.width!, spot: over.spot! })
          : isOpening(kind)
            ? commitPart({ kind: "addOpening", ...OPENINGS[kind], spot: over.spot! })
            : commitPart({ kind: "add", element: kind as ElementKind, width: ELEMENT_LIMITS[kind as ElementKind].width.default, spot: over.spot! })));
  if (why) placingStore.setState({ problem: why });
  else stopPlacing();
}

/** Puts it where it suits the house best, on the wall that was picked if that can take it. */
export function placeForMe() {
  const { placing: kind, from, walls } = placingStore.getState();
  if (!kind) return;
  const why = isGardenKind(kind)
    ? addGroundOutside(kind)
    : kind === "extension"
      ? addExtensionOutside(from)
      : kind === "balcony"
        ? addBalconyOutside(from)
        : isOpening(kind)
          ? kind === "window" || kind === "door"
            ? addOpeningOutside(kind, from ?? walls[0] ?? null)
            : addWide(kind, from ? [from, ...walls] : walls)
          : addFeature(kind, from ? [from, ...walls] : walls);
  if (why) return void placingStore.setState({ problem: why });
  stopPlacing();
}

/** Glass doors or a glass wall on the first of these walls with room, as near its middle as it fits. */
function addWide(kind: "glass_doors" | "glass_wall", walls: readonly Id[]): string | null {
  const { opening, size } = OPENINGS[kind];
  const plan = editor.current();
  for (const wallId of walls) {
    const level = plan.levels.find((l) => l.walls[wallId]);
    const length = level ? (deriveLevelGeometry(level).axes.get(wallId)?.length ?? 0) : 0;
    const middle = (length - size.width) / 2;
    for (let step = 0; step <= middle; step += 0.1)
      for (const offset of [middle + step, middle - step]) {
        const change = { kind: "addOpening", opening, size, spot: { wallId, offset } } as const;
        if (checkPart(change)) continue;
        const why = commitPart(change);
        if (!why) faceWalls3d([wallId]);
        return why;
      }
  }
  return `There's no wall with room for ${aNew(kind)}.`;
}

/** A porch, chimney or dormer on the first of these walls with room, picked and ready to drag. */
function addFeature(kind: ElementKind, walls: readonly Id[]): string | null {
  const plan = editor.current();
  const width = ELEMENT_LIMITS[kind].width.default;
  for (const wallId of walls) {
    const level = plan.levels.find((l) => l.walls[wallId]);
    const offset = level ? elementSpot(level, wallId, kind, width) : null;
    if (offset === null) continue;
    const why = commitPart({ kind: "add", element: kind, width, spot: { wallId, offset } });
    if (!why) faceWalls3d([wallId]);
    return why;
  }
  return `There's no wall with room for ${aNew(kind)}.`;
}
