import { ArmchairIcon, DoorIcon, EraserIcon, OutlineIcon, RoomIcon, SelectIcon, StairsIcon, WallIcon, WindowIcon } from "@/components/ui/icons";
import { design, editor, editorStores } from "../../state/editor";
import type { FurnitureKind } from "@/domain/plan/types";
import { placeOf, stepAvailable, stepOf, type Place, type Step } from "../../state/steps";
import { inRefine, only3d, type Mode, type PlanView, type SessionState, type ToolId, type Workspace } from "../../state/stores";
import { setPresentTab } from "../present/presentTabs";
import { toolController } from "../../tools/instance";

export interface ToolDef {
  id: ToolId;
  label: string;
  key: string;
  Icon: typeof SelectIcon;
  hint: string;
}

export const TOOLS: ReadonlyArray<ToolDef> = [
  { id: "select", label: "Select", key: "V", Icon: SelectIcon, hint: "Click to select. Drag walls, wall ends, doors and windows to edit them." },
  { id: "room", label: "Rooms", key: "R", Icon: RoomIcon, hint: "Click inside an enclosed room to name it and set its use." },
  { id: "wall", label: "Walls", key: "W", Icon: WallIcon, hint: "Click a start point, then click to place each end. Esc finishes the chain." },
  {
    id: "outline",
    label: "House outline",
    key: "O",
    Icon: OutlineIcon,
    hint: "Click the outside corners of the house; walls run straight across or up. Click the first corner or press Enter to finish, Backspace to undo a corner.",
  },
  { id: "door", label: "Doors", key: "D", Icon: DoorIcon, hint: "Hover a wall to preview, click to place a door." },
  { id: "window", label: "Windows", key: "N", Icon: WindowIcon, hint: "Hover a wall to preview, click to place a window." },
  {
    id: "furniture",
    label: "Furniture",
    key: "U",
    Icon: ArmchairIcon,
    hint: "Pick a piece, then click in a room to place it. It turns to sit against the nearest wall; hold Alt to place it freely, Shift+R to turn it.",
  },
  {
    id: "stairs",
    label: "Stairs",
    key: "S",
    Icon: StairsIcon,
    hint: "Click to place stairs up to the next floor; they settle against a wall when close. Shift+R turns them before you place them.",
  },
  {
    id: "erase",
    label: "Erase",
    key: "E",
    Icon: EraserIcon,
    hint: "Brush over rooms to erase them, then Regenerate to lay them out again. Halls, pinned rooms and everything else stay as they are.",
  },
];

/** Tools that need more than one floor. */
export const MULTI_FLOOR_TOOLS: ReadonlySet<ToolId> = new Set(["stairs"]);

const ALL_TOOLS: ReadonlyArray<ToolId> = TOOLS.map((t) => t.id);
const NO_TOOLS: ReadonlyArray<ToolId> = [];

/**
 * Every tool works in Refine (and from room variations, which they leave for
 * the plan) while the plan is on show; elsewhere, and under the 3D view, the
 * plan is for looking at.
 */
export function toolsFor(s: Pick<SessionState, "workspace" | "designView" | "show3d" | "view3d">): ReadonlyArray<ToolId> {
  return s.workspace === "design" && s.designView !== "board" && s.designView !== "compare" && !only3d(s) ? ALL_TOOLS : NO_TOOLS;
}

export function selectTool(id: ToolId) {
  toolController.reset();
  const at = editorStores.session.getState();
  const { mode } = at;
  const beside3d = at.show3d && at.view3d.split;
  // Furniture is placed in Inside; everything else that shapes the plan is in Layout.
  if (id === "furniture" && mode === "plan" && modeAvailable("interior")) openMode("interior");
  else if (id !== "furniture" && id !== "select" && mode === "interior" && !beside3d) openMode("plan");
  const s = editorStores.session.getState();
  // On the concept board, picking a tool opens the focused concept to work on; from variations, back to the plan.
  if (s.workspace === "design" && s.designView === "board") openConcept(s.designer.focusPlanId ?? editorStores.project.getState().activePlanId);
  else if (s.workspace === "design" && s.designView === "variations") editor.setDesignView("plan");
  // Tools work on the plan, so one picked over the 3D view brings the plan back.
  if (id !== "select" && only3d(editorStores.session.getState())) editor.setShow3d(false);
  editor.setTool(id);
  if (id === "furniture") requestAnimationFrame(() => toolController.revealBesideCatalog());
}

/** The three ways to see a plan: the 2D plan, the 3D view, or the plan furnished. */
export type ViewChoice = PlanView | "3d";

/** In the order of their shortcuts, Shift+1, 2 and 3. */
export const VIEW_CHOICES: ReadonlyArray<ViewChoice> = ["plan", "3d", "furnished"];

export const viewChoiceOf = (s: Pick<SessionState, "show3d" | "view">): ViewChoice => (s.show3d ? "3d" : s.view);

/**
 * Shows the plan, the furnished plan or the house in 3D, going to the place
 * that shows it: the bare plan is Layout's, the other two are Inside's (and
 * Finish has both).
 */
export function chooseView(view: ViewChoice) {
  toolController.reset();
  const place = placeOf(editorStores.session.getState());
  if (place === "finish") {
    setPresentTab("3d");
    if (view === "plan") view = "furnished";
  } else if (view === "plan") openMode("plan");
  else if (!(place === "outside" && view === "3d")) openMode("interior");
  const before = editorStores.session.getState();
  if (view === "3d") editor.setShow3d(true);
  else {
    editor.setShow3d(false);
    editor.setView(view, true);
  }
  // Side by side, the plan has half the canvas: reframe it when that changes.
  const after = editorStores.session.getState();
  if (before.view3d.split && before.show3d !== after.show3d) requestAnimationFrame(() => toolController.fitPlan());
}

/** The 3D view beside the plan, or over it. Side by side there's no room for its settings, so they fold away (the 3D bar reopens them). */
export function setSplit(split: boolean) {
  toolController.reset();
  editor.setView3d(split ? { split, panelOpen: false } : { split });
  if (!split) editor.setShow3d(true);
  requestAnimationFrame(() => toolController.fitPlan());
}

/** Opens the Furniture tool with a piece chosen, keeping the plan clear of the catalog. */
export function pickFurniture(kind: FurnitureKind) {
  if (only3d(editorStores.session.getState())) editor.setShow3d(false);
  editor.chooseFurniture(kind);
  requestAnimationFrame(() => toolController.revealBesideCatalog());
}

/** Opens a plan in Refine on the 2D plan, unless the user has picked a view. */
export function openConcept(planId: string) {
  editor.switchPlan(planId);
  if (editorStores.session.getState().workspace !== "design") editor.setWorkspace("design");
  editor.setDesignView("plan");
  if (!editorStores.session.getState().viewChosen) editor.setView("plan");
  editor.setDesigner({ focusPlanId: planId });
  requestAnimationFrame(() => toolController.fitPlan());
}

/** Back from a plan to the side-by-side concepts. */
export function showConcepts() {
  toolController.reset();
  editor.setDesignView("board");
}

export function selectWorkspace(workspace: Workspace) {
  const was = editorStores.session.getState().workspace;
  toolController.reset();
  if (was === "design" && workspace === "design") {
    showConcepts();
    return;
  }
  editor.setWorkspace(workspace);
  // Each step's panels cover a different part of the canvas, so reframe the plan beside them.
  requestAnimationFrame(() => toolController.fitPlan());
}

/** Generate from Requirements: opens Explore straight away (it shows the work in progress), then makes the layouts. */
export async function generateFromRooms() {
  if (editorStores.session.getState().workspace !== "design") selectWorkspace("design");
  else showConcepts();
  await design.generateLayouts();
}

/** Opens the plan in Refine without its furniture, to work on walls, doors and windows. */
export function editWalls() {
  const s = editorStores.session.getState();
  if (!inRefine(s)) openConcept(editorStores.project.getState().activePlanId);
  chooseView("plan");
}

/** Layout is always open; the other places work on a plan, so they wait for one. */
export const placeAvailable = (place: Place) => place === "layout" || stepAvailable(editorStores.project.getState(), "refine");

/** Goes to one of the four places in the top bar. */
export function openPlace(place: Place) {
  const s = editorStores.session.getState();
  if (placeOf(s) === place || !placeAvailable(place)) return;
  if (place === "finish") goToStep("review");
  else if (place === "layout") {
    if (s.mode === "plan") goToStep("refine");
    else openMode("plan");
  } else openMode(place === "outside" ? "exterior" : "interior");
}

/** Exterior and Interior work on a plan, so they wait for one, as Refine does. */
export const modeAvailable = (mode: Mode) => mode === "plan" || stepAvailable(editorStores.project.getState(), "refine");

/**
 * Opens one of the workspace's tabs. Plan goes back to the plan as it was
 * left (the 2D plan when coming from Exterior); Exterior shows the house in
 * 3D, square on to the front; Interior shows the plan furnished.
 */
export function openMode(mode: Mode) {
  const s = editorStores.session.getState();
  if (s.mode === mode || !modeAvailable(mode)) return;
  toolController.reset();
  if (mode !== "plan" && !inRefine(s)) openConcept(s.designer.focusPlanId ?? editorStores.project.getState().activePlanId);
  if (mode === "plan") {
    editor.setMode("plan");
    editor.setShow3d(false);
    editor.setView("plan");
    requestAnimationFrame(() => toolController.fitPlan());
    return;
  }
  if (mode === "exterior") {
    // Walls and what's on them are picked in this tab; anything inside the house isn't.
    const keep = s.selection?.kind === "wall" || s.selection?.kind === "house";
    if (!keep) editor.select(null);
    // The outside is the point here: the roof on, nothing cut away.
    editor.setView3d({ split: false, panelOpen: false, camera: "front", cameraKey: s.view3d.cameraKey + 1, display: { ...s.view3d.display, roof: true, cutaway: false } });
    setPresentTab("3d");
    editor.setShow3d(true);
  } else {
    if (s.selection?.kind === "wall") editor.select(null);
    setPresentTab("3d");
    // In 3D the rooms are looked into from above, so the roof is off.
    editor.setView3d({ panelOpen: !s.view3d.split, camera: "orbit", cameraKey: s.view3d.cameraKey + 1, display: { ...s.view3d.display, roof: false } });
    editor.setShow3d(false);
    editor.setView("furnished", true);
    editor.setTool("select");
    requestAnimationFrame(() => toolController.fitPlan());
  }
  editor.setMode(mode);
}

/** Goes to one of Layout's pages, or to Finish, if it has something to show. */
export function goToStep(step: Step) {
  const s = editorStores.session.getState();
  if (s.mode !== "plan" && stepAvailable(editorStores.project.getState(), step)) {
    editor.setShow3d(false);
    if (step !== "review") editor.setView("plan");
    editor.setMode("plan");
    if (stepOf(s) === step) return;
  }
  if (!stepAvailable(editorStores.project.getState(), step) || stepOf(s) === step) return;
  switch (step) {
    case "map":
      selectWorkspace("site");
      return;
    case "requirements":
      selectWorkspace("brief");
      return;
    case "explore":
      if (s.workspace === "design") showConcepts();
      else selectWorkspace("design");
      return;
    case "refine":
      editor.setShow3d(false);
      editor.setView("plan");
      openConcept(s.designer.focusPlanId ?? editorStores.project.getState().activePlanId);
      return;
    case "review":
      // From Explore, the layout in focus is the one reviewed.
      if (s.workspace === "design" && s.designView === "board" && s.designer.focusPlanId) editor.switchPlan(s.designer.focusPlanId);
      setPresentTab("3d");
      editor.setView3d({ split: false, panelOpen: false, camera: "orbit", cameraKey: s.view3d.cameraKey + 1, display: { ...s.view3d.display, roof: true, cutaway: false } });
      editor.setShow3d(false);
      selectWorkspace("review");
      editor.setView("furnished");
      return;
  }
}
