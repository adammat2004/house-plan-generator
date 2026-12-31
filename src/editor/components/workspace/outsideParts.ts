import { applyCommand, type ElementChanges, type NewExtension, type PlanCommand } from "@/domain/commands";
import { balconyChange, balconyCommands, nameBehind, placeBalcony } from "@/domain/exterior/balcony";
import { balconiesOf, groundOver, groundRect, placeGround, rectOverlap, sideOfGround } from "@/domain/exterior/grounds";
import { closeWindowNote } from "@/domain/exterior/closeWindows";
import { extensionById } from "@/domain/exterior/extensions";
import { ELEMENT_LABEL, ELEMENT_LIMITS, GROUND_LAYER, GROUND_LIMITS, inRoof, POOL_SURROUND } from "@/domain/exterior/catalog";
import type { ElementKind, GroundKind, Id, Level, NewElement, NewGround, Opening, PlanDocument, SectionRoof } from "@/domain/plan/types";
import { analyzeEnvelope } from "@/domain/geometry/envelope";
import { roundToPrecision } from "@/domain/geometry/numeric";
import { OPPOSITE_SIDE, SIDE_NORMAL } from "@/domain/geometry/outline";
import { overlapArea, polygonBounds, rectToPolygon } from "@/domain/geometry/polygons";
import type { Rect } from "@/domain/geometry/vector";
import { buildGarden } from "../../rendering/scene/garden";
import { houseAxes, newExtensionWidth } from "../../rendering/three/extensionDrag";
import { dormerShows, roofTakes } from "../../rendering/three/dormerFit";
import { faceWalls3d } from "../../rendering/three/registry";
import type { PartChange } from "../../rendering/three/viewer";
import { editor, editorStores } from "../../state/editor";
import { newIdPrefix } from "../../state/ids";
import { facingOf, outsideOf, rearSide } from "../../state/outside";
import { aim } from "../present/actions";
import { addOpeningHere } from "../shell/planActions";

/**
 * Picking, placing and moving porches, chimneys, dormers, balconies, doors,
 * windows, and what stands and lies in the garden, shared by the Exterior panel, the add bar and the 3D view.
 */

/** A new element with the usual sizes. */
export function newElement(kind: ElementKind, wallId: Id, offset: number, width: number = ELEMENT_LIMITS[kind].width.default): NewElement {
  if (kind === "porch") return { kind, wallId, offset, width, depth: ELEMENT_LIMITS.porch.depth.default, roof: "gabled" };
  if (kind === "chimney") return { kind, wallId, offset, width, depth: ELEMENT_LIMITS.chimney.depth.default };
  if (kind === "balcony") return { kind, wallId, offset, width, depth: ELEMENT_LIMITS.balcony.depth.default };
  if (kind === "solar" || kind === "rooflight") return { kind, wallId, offset, width, depth: ELEMENT_LIMITS[kind].depth.default };
  return { kind, wallId, offset, width, roof: "gabled" };
}

/** Picks a porch, chimney, dormer or balcony: its floor comes on show, and it's selected. */
export function pickElement(plan: PlanDocument, elementId: Id) {
  const level = plan.levels.find((l) => l.elements?.[elementId]);
  if (!level) return;
  editor.setActiveLevel(level.id === plan.levels[0].id ? null : level.id);
  editor.select({ kind: "element", id: elementId });
}

/** Picks an outside wall: its floor comes on show, and the wall is selected. */
export function pickWall(plan: PlanDocument, wallId: Id) {
  const level = plan.levels.find((l) => l.walls[wallId]);
  if (!level) return;
  editor.setActiveLevel(level.id === plan.levels[0].id ? null : level.id);
  editor.select({ kind: "wall", id: wallId });
}

/** Picks an extension, on the ground floor. */
export function pickExtension(extensionId: Id) {
  editor.setActiveLevel(null);
  editor.select({ kind: "extension", id: extensionId });
}

/** Picks something in the garden, on the ground floor. */
export function pickGround(groundId: Id) {
  editor.setActiveLevel(null);
  editor.select({ kind: "ground", id: groundId });
}

/** Picks a wing of the house, by the wall at its end. */
export function pickWing(plan: PlanDocument, wallId: Id) {
  const level = plan.levels.find((l) => l.walls[wallId]);
  if (!level) return;
  editor.setActiveLevel(level.id === plan.levels[0].id ? null : level.id);
  editor.select({ kind: "wing", id: wallId });
}

/** The roof a new extension starts with: flat beside a taller house or a flat roof, else the house's own shape. */
function newExtensionRoof(): SectionRoof {
  const form = editorStores.project.getState().appearance?.roofForm;
  return { form: editor.current().levels.length > 1 || !form ? "flat" : form };
}

/** The id the next extension takes; made fresh after each one lands. */
let nextExtensionId = `${newIdPrefix()}-ext`;

/** Adds one and picks it. Null when done, else why not. */
function addExtension(extension: Omit<NewExtension, "id">): string | null {
  const id = nextExtensionId;
  const result = editor.dispatch({ type: "addExtension", extension: { ...extension, id } });
  if (!result.ok) return result.issues[0]?.message ?? "An extension doesn't fit there.";
  nextExtensionId = `${newIdPrefix()}-ext`;
  pickExtension(id);
  return null;
}

/** A new extension by click: in the middle of the picked ground-floor wall, else at the back of the house, else wherever there's room. */
export function addExtensionOutside(wallId: Id | null): string | null {
  const plan = editor.current();
  const ground = plan.levels[0];
  const axes = houseAxes(ground);
  const walls = outsideOf(plan)[0]?.walls.filter((w) => axes.has(w.wallId)) ?? [];
  const order = [...walls.filter((w) => w.wallId === wallId), ...(["back", "left", "right", "front"] as const).flatMap((f) => walls.filter((w) => w.facing === f).sort((a, b) => b.length - a.length))];
  for (const w of order) {
    const axis = axes.get(w.wallId)!;
    const width = newExtensionWidth(axis);
    const extension = { wallId: w.wallId, width, offset: (axis.length - width) / 2, roof: newExtensionRoof() };
    if (!applyCommand(plan, { type: "addExtension", extension }).ok) continue;
    const why = addExtension(extension);
    if (!why) faceWalls3d([w.wallId]);
    return why;
  }
  return "There's no wall with room for an extension. Make the house bigger first.";
}

/** Another like it: beside it on its wall if there's room, else on another wall. Null when done, else why not. */
export function copyExtension(extensionId: Id): string | null {
  const plan = editor.current();
  const x = extensionById(plan.levels[0], extensionId);
  if (!x) return "That extension no longer exists.";
  const axes = houseAxes(plan.levels[0]);
  const order = [x.beyondWallId, x.hostWallId, ...[...axes.keys()].filter((id) => id !== x.beyondWallId && id !== x.hostWallId)];
  for (const wallId of order) {
    const axis = axes.get(wallId);
    if (!axis) continue;
    const extension = { copyOf: extensionId, wallId, offset: (axis.length - x.width) / 2 };
    if (applyCommand(plan, { type: "addExtension", extension }).ok) return addExtension(extension);
  }
  return "There's no wall with room for another one this size.";
}

/** The terrace and drives the garden is drawn with while the plan has none of its own, as a patio and driveways that could take their place. */
export function drawnGrounds(level: Level): { patio: NewGround | null; driveways: NewGround[] } {
  const garden = buildGarden(level, editorStores.project.getState().site);
  if (!garden) return { patio: null, driveways: [] };
  const terrace = garden.terrace[0];
  const front = OPPOSITE_SIDE[garden.rear];
  const within = (g: NewGround): NewGround => {
    const { width, depth } = GROUND_LIMITS[g.kind];
    return { ...g, width: Math.min(Math.max(g.width, width.min), width.max), depth: Math.min(Math.max(g.depth, depth.min), depth.max) };
  };
  return {
    patio: terrace ? within({ kind: "patio", ...groundOver(polygonBounds(terrace), garden.rear) }) : null,
    driveways: garden.drives.map((r) => within({ kind: "driveway", ...groundOver(r, front) })),
  };
}

/** Turns the view to something in the garden that the house may be hiding. */
function showGround(level: Level, ground: NewGround) {
  const rear = rearSide(editor.current());
  const facing = facingOf(sideOfGround(level, ground), rear);
  const camera = editorStores.session.getState().view3d.camera;
  if (facing === "back") aim("exterior");
  // Framed again, to take in a garage beside the house.
  else if (camera === "aerial") aim("aerial");
  // From above and to one side, where its handles stand apart; that view is from the south-east.
  else aim(rear === "north" || rear === "west" ? "orbit" : "front");
}

/** Adds one and picks it. Null when done, else why not. */
export function addGround(ground: NewGround): string | null {
  const before = new Set(Object.keys(editor.current().levels[0].grounds ?? {}));
  const result = editor.dispatch({ type: "addGround", ground });
  if (!result.ok) return result.issues[0]?.message ?? "That doesn't fit there.";
  const id = Object.keys(editor.current().levels[0].grounds ?? {}).find((g) => !before.has(g));
  if (id) pickGround(id);
  return null;
}

/** Something new in the garden by click: the terrace or drive already drawn becomes one to change, else it goes where one usually does. */
export function addGroundOutside(kind: GroundKind): string | null {
  const level = editor.current().levels[0];
  const drawn = drawnGrounds(level);
  const ground = (kind === "patio" ? drawn.patio : kind === "driveway" ? drawn.driveways[0] : null) ?? placeGround(level, kind, { avoid: balconiesOf(editor.current()), site: editorStores.project.getState().site });
  if (typeof ground === "string") return ground;
  const why = addGround(ground);
  if (why) return why;
  const close = ground.kind === "garage" ? closeWindowNote(level, ground) : "";
  if (close) editor.notify("info", `Added a garage.${close}`);
  showGround(level, ground);
  return null;
}

/** Another like it, beside it: on whichever side is clear. Null when done, else why not. */
export function copyGround(groundId: Id): string | null {
  const plan = editor.current();
  const level = plan.levels[0];
  const g = level.grounds?.[groundId];
  if (!g) return "That's no longer in the garden.";
  const out = SIDE_NORMAL[g.facing];
  const along = { x: -out.y || 0, y: out.x || 0 };
  const gap = GROUND_LAYER[g.kind] === "edge" ? 0 : g.kind === "pool" ? 2 * POOL_SURROUND : GROUND_LAYER[g.kind] === "building" ? 0.5 : 0.3;
  const others = Object.values(level.grounds ?? {}).map(groundRect);
  const beside = (v: { x: number; y: number }, by: number) => ({ ...g, id: undefined, position: { x: roundToPrecision(g.position.x + v.x * by), y: roundToPrecision(g.position.y + v.y * by) } }) as NewGround;
  const across = g.width + gap;
  const deep = g.depth + gap;
  const spots = [1, 2].flatMap((n) => [beside(along, across * n), beside(along, -across * n), beside(out, deep * n), beside(out, -deep * n)]);
  for (const ground of spots) {
    const rect = groundRect(ground);
    if (others.some((r) => rectOverlap(r, rect) > 0.01) || !applyCommand(plan, { type: "addGround", ground }).ok || !clearOfHouse(level, rect)) continue;
    return addGround(ground);
  }
  return "There's no room for another one this size beside it.";
}

function clearOfHouse(level: Level, rect: Rect): boolean {
  const env = analyzeEnvelope(level);
  return !env.ok || overlapArea(rectToPolygon(rect), { outer: env.info.outsideRing, holes: [] }) < 0.01;
}

/** Why dormers can't be added now, or null when they can. */
export function dormerProblem(): string | null {
  const roofForm = editorStores.project.getState().appearance?.roofForm;
  return roofForm === "hipped" || roofForm === "gabled" ? null : "Dormers need a pitched roof. Pick a hipped or gabled roof under Whole house first.";
}

const NO_SLOPE = "A dormer needs a roof slope above the wall, and this is a gable end or has none. Try another side.";

/** Whether a dormer, solar panels or a rooflight here would show on the roof as it is now. */
export function showsOnRoof(kind: ElementKind, at: { wallId: Id; offset: number; width: number }): boolean {
  const look = editorStores.project.getState().appearance;
  return !!look && (kind === "dormer" ? dormerShows(editor.current(), look, at) : roofTakes(editor.current(), look, kind as "solar" | "rooflight", at));
}

/** Why one can't go here in the roof, or null when it can. */
function roofProblem(kind: ElementKind, at: { wallId: Id; offset: number; width: number }): string | null {
  if (kind === "dormer") return dormerProblem() ?? (showsOnRoof(kind, at) ? null : NO_SLOPE);
  return showsOnRoof(kind, at) ? null : "There's no roof slope with room above this wall. Try another side.";
}

/** Picks a door or window: its floor comes on show, and it's selected. */
export function pickOpening(plan: PlanDocument, openingId: Id) {
  const level = plan.levels.find((l) => l.openings[openingId]);
  if (!level) return;
  editor.setActiveLevel(level.id === plan.levels[0].id ? null : level.id);
  editor.select({ kind: "opening", id: openingId });
}

/** The id the next door or window added from outside takes; made fresh after each one lands. */
let nextOpeningId = `${newIdPrefix()}-out`;

function commandFor(change: PartChange): PlanCommand {
  switch (change.kind) {
    case "move":
      return { type: "updateElement", elementId: change.elementId, changes: { wallId: change.spot.wallId, offset: change.spot.offset } };
    case "add":
      return { type: "addElement", element: newElement(change.element, change.spot.wallId, change.spot.offset, change.width) };
    case "moveOpening":
      return { type: "updateOpening", openingId: change.openingId, changes: { wallId: change.spot.wallId, offset: change.spot.offset, ...(change.sill !== undefined ? { sillHeight: change.sill } : {}) } };
    case "addGround":
      return { type: "addGround", ground: change.ground };
    case "addExtension":
      return { type: "addExtension", extension: { wallId: change.spot.wallId, offset: change.spot.offset, width: change.width, roof: newExtensionRoof() } };
    case "addOpening": {
      const { size, spot } = change;
      const base = { id: nextOpeningId, wallId: spot.wallId, offset: spot.offset, width: size.width, height: size.height };
      // Outside walls run counterclockwise, so a door swinging to the left opens into the house.
      const opening: Opening = change.opening === "door" ? { ...base, kind: "door", hinge: "start", swingSide: "left" } : { ...base, kind: "window", sillHeight: size.sill, ...(size.style ? { style: size.style } : {}) };
      return { type: "addOpening", opening };
    }
  }
}

/** Changes a porch, chimney, dormer or balcony, a balcony's own doors going with it. Null when done, else why not. */
export function changeElement(elementId: Id, changes: ElementChanges): string | null {
  const commands = balconyChange(editor.current(), elementId, changes, `${newIdPrefix()}-`);
  if (typeof commands === "string") return commands;
  const result = editor.dispatchAll(commands);
  return result && !result.ok ? (result.issues[0]?.message ?? "That doesn't fit there.") : null;
}

/** A new balcony off the room it suits best: on the picked upstairs wall if there is one, else at the back. Null when done, else why not. */
export function addBalconyOutside(wallId: Id | null): string | null {
  const plan = editor.current();
  const floors = outsideOf(plan);
  if (floors.length < 2) return "A balcony goes on an upper floor. Add a storey first.";
  const floor = floors.slice(1).find((f) => f.walls.some((w) => w.wallId === wallId)) ?? floors[1];
  const sides = (["back", "left", "right", "front"] as const).map((facing) => floor.walls.filter((w) => w.facing === facing).map((w) => w.wallId));
  const picked = floor.walls.some((w) => w.wallId === wallId) ? [[wallId!]] : [];
  const spot = placeBalcony(plan, floor.level, { walls: [...picked, ...sides] }, `${newIdPrefix()}-`);
  if (typeof spot === "string") return spot;
  const result = editor.dispatchAll(spot.commands);
  if (!result?.ok) return result?.issues[0]?.message ?? "A balcony doesn't fit there.";
  const room = nameBehind(floor.level, spot.roomId);
  editor.notify("info", `Added a balcony${room ? ` off the ${room}` : ""}${spot.note}.`);
  const now = editor.current();
  const before = new Set(Object.keys(floor.level.elements ?? {}));
  const id = Object.keys(now.levels.find((l) => l.id === floor.level.id)?.elements ?? {}).find((e) => !before.has(e));
  if (id) pickElement(now, id);
  // Round to the side it's on, unless that wall was the one being looked at.
  faceWalls3d([spot.balcony.wallId]);
  return null;
}

const BALCONY_UPSTAIRS = "A balcony goes on an upper floor. Add a storey first, or pick a wall upstairs.";

/** Null when the move or addition would be accepted, else why not, in words. */
export function checkPart(change: PartChange): string | null {
  const plan = editor.current();
  const moved = change.kind === "move" ? plan.levels.map((l) => l.elements?.[change.elementId]).find(Boolean) : undefined;
  const kind = change.kind === "add" ? change.element : moved?.kind;
  if (kind && inRoof(kind) && (change.kind === "add" || change.kind === "move")) {
    const why = roofProblem(kind, { ...change.spot, width: change.kind === "add" ? change.width : moved!.width });
    if (why) return why;
  }
  if (change.kind === "add" && change.element === "balcony" && plan.levels[0].walls[change.spot.wallId]) return BALCONY_UPSTAIRS;
  const result = applyCommand(plan, commandFor(change));
  return result.ok ? null : (result.issues[0]?.message ?? "That doesn't fit there.");
}

/** Makes the move or addition, and picks what moved or was added. Null when done, else why not. */
export function commitPart(change: PartChange): string | null {
  const why = checkPart(change);
  if (why) return why;
  if (change.kind === "addGround") return addGround(change.ground);
  if (change.kind === "addExtension") return addExtension({ wallId: change.spot.wallId, offset: change.spot.offset, width: change.width, roof: newExtensionRoof() });
  if (change.kind === "addOpening" || change.kind === "moveOpening") {
    const command = commandFor(change);
    const result = editor.dispatch(command);
    if (!result.ok) return result.issues[0]?.message ?? "That doesn't fit there.";
    const id = change.kind === "moveOpening" ? change.openingId : nextOpeningId;
    if (change.kind === "addOpening") nextOpeningId = `${newIdPrefix()}-out`;
    pickOpening(editor.current(), id);
    return null;
  }
  const before = new Set(editor.current().levels.flatMap((l) => Object.keys(l.elements ?? {})));
  const element = change.kind === "add" ? newElement(change.element, change.spot.wallId, change.spot.offset, change.width) : null;
  if (element?.kind === "balcony") {
    // A balcony comes with doors onto it, in one step to undo.
    const made = balconyCommands(editor.current(), element, `${newIdPrefix()}-`);
    if (typeof made === "string") return made;
    const result = editor.dispatchAll(made.commands);
    if (!result?.ok) return result?.issues[0]?.message ?? "A balcony doesn't fit there.";
    if (made.note) editor.notify("info", `Added a balcony${made.note}.`);
  } else if (change.kind === "move") {
    const refused = changeElement(change.elementId, { wallId: change.spot.wallId, offset: change.spot.offset });
    if (refused) return refused;
  } else {
    const result = editor.dispatch(commandFor(change));
    if (!result.ok) return result.issues[0]?.message ?? "That doesn't fit there.";
  }
  const plan = editor.current();
  const id = change.kind === "move" ? change.elementId : plan.levels.flatMap((l) => Object.keys(l.elements ?? {})).find((e) => !before.has(e));
  if (id) pickElement(plan, id);
  return null;
}

/** "Porch on the front wall" and the like. */
export const partLabel = (kind: ElementKind, wallName: string | null) => (wallName ? `${ELEMENT_LABEL[kind]} on the ${wallName.toLowerCase()}` : ELEMENT_LABEL[kind]);

/** A storey on top with its rooms and stairs, its windows lined up over the floor below and the dormers carried up into its roof. Null when done, else why not. */
export function addStorey(): string | null {
  const result = editor.addFloor();
  if (!result.ok) return result.issues[0]?.message ?? "Another storey doesn't fit.";
  editor.select(null);
  editor.setActiveLevel(null);
  return null;
}

/** Takes the top storey off, and what's on it. Null when done, else why not. */
export function removeStorey(): string | null {
  const plan = editor.current();
  if (plan.levels.length < 2) return "A house keeps its ground floor.";
  const top = plan.levels[plan.levels.length - 1];
  editor.select(null);
  editor.setActiveLevel(null);
  const result = editor.removeFloor(top.id);
  return result.ok ? null : (result.issues[0]?.message ?? "That storey can't come off.");
}

/**
 * A door or window of the usual size on the picked wall, else the front
 * wall of the ground floor: in the middle of the widest clear stretch.
 */
export function addOpeningOutside(kind: "window" | "door", wallId: Id | null): string | null {
  const plan = editor.current();
  const wall = wallId ?? outsideOf(plan)[0]?.walls.find((w) => w.facing === "front")?.wallId ?? null;
  if (!wall) return "There's no outside wall to put it on.";
  const before = new Set(plan.levels.flatMap((l) => Object.keys(l.openings)));
  addOpeningHere(wall, kind);
  const added = editor.current().levels.flatMap((l) => Object.keys(l.openings)).find((id) => !before.has(id));
  return added ? null : `There's no room for a ${kind} on that wall. Drag one to where you want it instead.`;
}
