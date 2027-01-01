import { createStore, type StoreApi } from "zustand/vanilla";
import { normaliseBrief, type HouseBrief } from "@/domain/brief/schema";
import { applyCommand, type CommandResult, type PlanCommand, type PlanIssue } from "@/domain/commands";
import { DEFAULT_HOUSE, DOOR_PRESET, STAIR_PRESET, WINDOW_PRESET } from "@/domain/plan/defaults";
import type { RoomGoal } from "@/domain/design/intent";
import type { ProposalImpact } from "@/domain/design/impact";
import { FURNITURE_CATALOG } from "@/domain/furniture/catalog";
import { furnishPlanCommand, furnishRoom } from "@/domain/furniture/furnish";
import { furnitureInRoom } from "@/domain/furniture/layout";
import { layoutsInside } from "@/domain/project/fromOutline";
import { addFilledFloor, filledText, fillTopFloor, type FilledFloor } from "@/domain/design/fillFloor";
import { movedStairsText, moveStairsToHall } from "@/domain/design/moveStairs";
import { furnishInStyleCommands } from "@/domain/interior/furnishInStyle";
import { changesLayout, tidyByHand } from "@/domain/agent/knockOns";
import { newlyHidden } from "@/domain/exterior/hidden";
import { levelKeepOut } from "@/domain/geometry/stairs";
import { turn } from "@/domain/furniture/geometry";
import { raiseExtension } from "@/domain/design/extensionStoreys";
import { extensionStoreys } from "@/domain/exterior/extensions";
import { changedLevelId, floorAt, floorIndex, floorsOf, levelById, levelOf, storeyName } from "@/domain/plan/levels";
import { addFilledBasement, BASEMENT_ROOM_NAME, basementText, type BasementRoom } from "@/domain/design/basement";
import type { Furniture, FurnitureKind, FurnitureRotation, Id, Level, PlanDocument, Point2, Staircase, StairShape } from "@/domain/plan/types";
import {
  DEFAULT_APPEARANCE,
  sameAppearance,
  INTERIOR_STYLE_LABEL,
  MAX_PLANS,
  MAX_VERSIONS,
  nextPlanLabel,
  PROJECT_FORMAT,
  PROJECT_SCHEMA_VERSION,
  projectFromPlan,
  type Appearance,
  type InteriorStyle,
  type Sizing,
  type PlanVariantMeta,
  type PlanVersion,
  type ProjectDetails,
  type ProjectDocument,
} from "@/domain/project/schema";
import type { Site } from "@/domain/project/site";
import { restyleHouse } from "@/domain/agent/houseStyle";
import { setExteriorAppearance, type ExteriorChange, type ExteriorPresetId } from "@/domain/project/exterior";
import { DEFAULT_VIEWPORT, type Viewport } from "../viewport/viewport";
import { createHistory, pushHistory, redoHistory, undoHistory, type History } from "./history";
import { newIdPrefix } from "./ids";

/** "house" selects the envelope as a whole; its id is the level id. "stairs" are a staircase, by its id. */
/** "element" is a porch, chimney, dormer or balcony, "extension" and "wing" (by its end wall) sections of the house, "ground" a patio, driveway or garage in the garden: all picked in Exterior. */
export type EntityKind = "wall" | "opening" | "room" | "house" | "furniture" | "stairs" | "element" | "extension" | "wing" | "ground";
export type Selection = { kind: EntityKind; id: Id } | null;
export type ToolId = "select" | "wall" | "room" | "door" | "window" | "furniture" | "outline" | "stairs" | "erase";

/** A house outline being drawn: outside-face corners so far, and where the next one would go. */
export interface OutlineDraft {
  points: Point2[];
  cursor: Point2 | null;
  /** Why the outline, closed now, wouldn't make a house; null when it would. */
  problem: string | null;
}
/**
 * Same canvas, different jobs, one per step: Site (Map) places the house on
 * its plot, Brief (Requirements) collects what the house needs, Design holds
 * the layouts (Explore) and Refine (one plan, every part of it editable), and
 * Review sums the chosen design up. Outside Refine the plan is for looking at.
 */
export type Workspace = "site" | "brief" | "design" | "review";

/**
 * How Refine and Review draw the plan: "plan" is the plan without furniture,
 * for working on the layout; "furnished" adds the furniture, which can then
 * be picked and moved. Walls, doors and windows can be edited in both. The
 * 3D view (`show3d`) goes over either, or beside it when split.
 */
export type PlanView = "plan" | "furnished";
export type CameraMode = "orbit" | "pan" | "walk" | "interior" | "aerial" | "exterior" | "front" | "back" | "side";
/**
 * Where the Map step is in its wizard. Session-only: it isn't the real
 * site data (`ProjectState.site`), only which screen to show. "ask" is the
 * opening choice; it's skipped once the project already has a dream plot or
 * a traced site, so returning to Map goes straight back to where you were.
 */
export interface SiteUiState {
  mode: "ask" | "dream" | "trace";
  /** Which guided task is open, while `mode` is "trace". */
  stage: "find" | "trace" | "road" | "entrance" | "wastewater" | "done";
  /** Set by SiteMap when the satellite map itself can't load, so the legacy plot form fills in (design review R4). */
  mapFailed: boolean;
}

export const DEFAULT_SITE_UI: SiteUiState = { mode: "ask", stage: "find", mapFailed: false };

export type LightingPreset = "morning" | "midday" | "evening" | "night";

/** How the 3D view is set up. Session-only: the house's look itself is in the project's appearance. */
export interface View3DState {
  /** The 3D view beside the plan rather than over it. */
  split: boolean;
  camera: CameraMode;
  /** Bumped to ask the camera to reframe even when the mode is unchanged. */
  cameraKey: number;
  /** The room the interior camera stands in (else the selected or largest day room). */
  interiorRoomId: Id | null;
  display: { roof: boolean; cutaway: boolean; dimensions: boolean; landscape: boolean; furniture: boolean };
  /** In a house of several floors, the highest floor shown (the cutaway cuts it); every floor when null. */
  upTo: Id | null;
  lighting: LightingPreset;
  shadows: boolean;
  /** Turns the sun around the house, degrees. */
  sunAzimuth: number;
  ground: "lawn" | "gravel" | "paving";
  sky: "clear" | "overcast";
  panelTab: "camera" | "look" | "show";
  panelOpen: boolean;
  /** How many exterior look changes (a style preset, a finish) can be taken back with `undoLook`. */
  lookUndoDepth: number;
  /** How many of those, once taken back, can be put on again. */
  lookRedoDepth: number;
}

export const DEFAULT_VIEW3D: View3DState = {
  split: false,
  camera: "orbit",
  cameraKey: 0,
  interiorRoomId: null,
  display: { roof: false, cutaway: false, dimensions: false, landscape: true, furniture: true },
  upTo: null,
  lighting: "evening",
  shadows: true,
  sunAzimuth: 0,
  ground: "lawn",
  sky: "clear",
  panelTab: "camera",
  panelOpen: true,
  lookUndoDepth: 0,
  lookRedoDepth: 0,
};
export type DragKind = "drag-wall" | "drag-end" | "drag-opening" | "drag-opening-edge" | "drag-furniture" | "drag-furniture-size" | "drag-outline" | "drag-corner" | "drag-angled" | "drag-stairs";

/** A line drawn while dragging to show what the dragged thing lines up with, in world metres. */
export interface Guide {
  a: Point2;
  b: Point2;
}

/** The room inspector's tabs; see RoomInspector. */
export type InspectorTab = "design" | "furniture" | "dimensions" | "connections";

export interface PanelState {
  inspectorCollapsed: boolean;
  layersOpen: boolean;
  /** A tab asked for from outside the inspector (the selection toolbar's Edit); the inspector opens it, then clears this. */
  inspectorTab: InspectorTab | null;
}

/**
 * Project-level state around the plan being edited: the brief and the
 * alternative plans. The active plan's undo history lives in the document
 * store; the other plans keep theirs here, so switching plans never loses
 * undo steps.
 */
export interface ProjectState {
  id: Id;
  name: string;
  brief: HouseBrief;
  details: ProjectDetails | undefined;
  appearance: Appearance | undefined;
  /** Where generated layouts get their house size; undefined means the user's own house. */
  sizing: Sizing | undefined;
  /** The plot, its gaps and north (Map); undefined until set. */
  site: Site | undefined;
  /** Ordered as shown in the variation tray. */
  plans: PlanVariantMeta[];
  activePlanId: Id;
  parked: Record<Id, History>;
  /** Saved versions of the plans, oldest first. */
  versions: PlanVersion[];
  /** Increments on every project-level change (brief, plans, names). */
  revision: number;
}

/** A room-level change offered in the AI Designer, applied only when the user asks. */
export interface Proposal {
  id: string;
  /** Short name, e.g. "Larger kitchen". */
  title: string;
  summary: string;
  goal?: RoomGoal;
  /** The planner's key for this option, so "more" never repeats it. */
  variant?: string;
  document: PlanDocument;
  roomIds: Id[];
  /** The plan it was made from; once the plan changes, the proposal is stale. */
  source: PlanDocument;
  /** "saved" once kept as a plan of its own. Whether it's applied is worked out from the history (design.statusOf), so undo puts it back. */
  state: "open" | "applied" | "saved";
  /** What it changes, measured on the plans (null when the room can't be followed). */
  impact?: ProposalImpact | null;
  /** "A", "B", "C" among the options shown together. */
  letter?: string;
}

/**
 * An option shown on the plan without becoming part of it: the canvas, the
 * inspector and 3D draw `document`, while the history, autosave and undo
 * stay on the plan as it is. Nothing can be edited until it's applied or
 * left; changing the plan any other way leaves it.
 */
export interface Staged {
  proposalId: string;
  document: PlanDocument;
  /** The plan it was made from: it's only shown while that is the plan. */
  source: PlanDocument;
  roomIds: Id[];
  /** "B · Open plan", and the size change, for the banner. */
  title: string;
  delta: string | null;
  /** True while "hold to compare" shows the plan as it is. */
  peek: boolean;
}

export interface ChatMessage {
  id: number;
  role: "user" | "assistant";
  text: string;
  proposals?: Proposal[];
  /** Offer to generate new layouts after the brief changed. */
  offerGenerate?: boolean;
}

export interface DesignerState {
  status: "idle" | "running";
  /** What the last request produced, shown in the brief. */
  lastResult: { tone: "success" | "info" | "error"; message: string; notes: string[]; /** Offer to size houses from the rooms instead. */ offerAutoSize?: boolean } | null;
  /** The concept shown in the board's detail panel. */
  focusPlanId: Id | null;
  /** The AI Designer panel beside a plan in Designs. */
  panelOpen: boolean;
  chat: ChatMessage[];
  /** Whether Claude reads requests ("available"), or the built-in rules do ("off"). */
  ai: "unknown" | "available" | "off";
  /** The last whole-plan generation, for the Layouts page (see design.ts). Null before any. */
  generation: Generation | null;
}

/**
 * One run of "make layouts". Every run ends in done, nofit or failed:
 *
 *   reading (notes, AI on) ─▶ planning ─┬─▶ done    layouts added
 *        │ AI fails: noted, carries on ─┤
 *   (no notes / AI off) ───────────────▶├─▶ nofit   the rooms don't fit; message says why
 *                                       └─▶ failed  something broke; layouts already there stay
 */
export interface Generation {
  phase: "reading" | "planning" | "done" | "nofit" | "failed";
  /** ms since epoch; the Layouts page shows its loading state for at least a moment from here. */
  startedAt: number;
  message?: string;
}

/**
 * Designs shows every concept side by side, one concept opened for refining,
 * or one room of it beside its variations.
 */
export type DesignView = "board" | "plan" | "variations" | "compare";

/**
 * The workspace's three tabs. Plan holds everything about the layout (the
 * plot, the rooms, the layouts and the plan itself); Exterior and Interior
 * work on the open plan, so they always sit on Refine: Exterior with the
 * house in 3D, Interior with the plan furnished.
 */
export type Mode = "plan" | "exterior" | "interior";

/** "Generate variations" on a room: the current room beside alternatives to it. */
export interface VariationsState {
  roomId: Id;
  /** The plan the options were made from; applying requires it to still be current. */
  source: PlanDocument;
  options: Proposal[];
  /** The option shown in the detail panel ("current" for the room as it is). */
  focusId: string;
  /** Two options (or "current") side by side. */
  compare: [string, string] | null;
}

export interface Notice {
  id: number;
  tone: "error" | "info" | "success";
  message: string;
  entityIds: Id[];
}

export interface Preview {
  document: PlanDocument;
  /** Why the latest pointer position couldn't be applied; the preview shows the last valid state. */
  issue: PlanIssue | null;
  changed: boolean;
  createdIds: Id[];
}

export interface DocumentState {
  history: History;
  preview: Preview | null;
  staged: Staged | null;
  notice: Notice | null;
  /** Increments on every committed change (edits, undo, redo, load). */
  revision: number;
}

export type SnapKind = "endpoint" | "junction" | "wall" | "centre" | "grid" | "free";

export interface SnapIndicator {
  point: Point2;
  kind: SnapKind;
}

export interface WallDraft {
  start: Point2;
  end: Point2;
  valid: boolean;
}

export interface OpeningDraft {
  wallId: Id;
  kind: "door" | "window";
  offset: number;
  width: number;
  valid: boolean;
  message: string | null;
}

/** The piece the Furniture tool is about to place, following the pointer. */
export interface FurnitureDraft {
  item: Omit<Furniture, "id">;
  /** Where it would land is clear of walls, doors and other pieces. */
  clear: boolean;
}

/** Stairs the Stairs tool would place, and whether they'd fit there. */
export interface StairsDraft {
  staircase: Staircase;
  valid: boolean;
  message: string | null;
}

export interface Settings {
  snapEnabled: boolean;
  gridVisible: boolean;
  gridSize: number;
  internalThickness: number;
  door: { width: number; height: number };
  window: { width: number; height: number; sillHeight: number };
  /** What the Furniture tool places, and which way free-standing pieces face. */
  furniture: { kind: FurnitureKind; rotation: FurnitureRotation; /** The design picked; absent follows the room's style. */ design?: string };
  /** What the Stairs tool places. */
  stairs: { shape: StairShape; turn: "left" | "right"; rotation: FurnitureRotation; width: number; going: number };
}

export interface SessionState {
  /** The floor shown on the plan and edited; null (or a floor that's gone) is the ground floor. */
  activeLevelId: Id | null;
  /** Which of the workspace's tabs is open; see Mode. */
  mode: Mode;
  /**
   * The chat column folded to a rail (true) or open (false) by the user; null leaves it to the view (see chatFolded):
   * open everywhere except room variations and side-by-side 3D, whose panels need the width.
   */
  chatFolded: boolean | null;
  /** Whether what's been said shows over the house in Outside. It starts closed there, and doesn't follow the column. */
  outsideChat: boolean;
  workspace: Workspace;
  designView: DesignView;
  /** Refine's view of the plan; see PlanView. */
  view: PlanView;
  /** Set once the user picks a view, after which Refine stops choosing one for them. */
  viewChosen: boolean;
  /** The house in 3D, over the plan (or beside it when `view3d.split`), in Refine and Review. */
  show3d: boolean;
  variations: VariationsState | null;
  /** The two plans side by side in "compare", left and right. */
  comparePlans: [Id, Id] | null;
  view3d: View3DState;
  site: SiteUiState;
  tool: ToolId;
  /** Rooms brushed over with the Erase tool, to be laid out again together. */
  erased: Id[];
  /** The Furnish & Render panel is open over Refine. */
  renderOpen: boolean;
  /** Putting a camera down on the plan: waiting for where it stands (eye null), then for what it looks at. */
  cameraPick: { eye: Point2 | null } | null;
  /** Cameras put down this session, newest first, for the Furnish & Render panel. */
  cameraSpots: Array<{ id: string; roomId: Id; eye: Point2; look: Point2 }>;
  selection: Selection;
  hover: Selection;
  viewport: Viewport;
  /** True while the view is as Fit left it; any manual pan or zoom clears it, and only a fitted view refits itself. */
  viewportFitted: boolean;
  /** The scale Fit last chose, for showing zoom as a percentage. */
  fitScale: number | null;
  settings: Settings;
  cursor: Point2 | null;
  snap: SnapIndicator | null;
  /** Alignment lines while a drag snaps to something in line with it. */
  guides: Guide[];
  wallDraft: WallDraft | null;
  openingDraft: OpeningDraft | null;
  furnitureDraft: FurnitureDraft | null;
  stairsDraft: StairsDraft | null;
  outlineDraft: OutlineDraft | null;
  /** A drawn outline waiting for the user to confirm it replaces a house with rooms in it. */
  outlineConfirm: { outline: Point2[] } | null;
  /** The "Furnish in style" dialog: which rooms it is for (absent: the whole house). */
  furnishDialog: { roomIds?: Id[] } | null;
  /** The "Design the inside with AI" dialog: which rooms it is for (absent: the whole house). */
  designInside: { roomIds?: Id[] } | null;
  panning: boolean;
  /** The drag gesture in progress, if any (drives live measurement overlays). */
  drag: DragKind | null;
  panels: PanelState;
  designer: DesignerState;
  /** Set once the saved plan (if any) has been loaded. */
  ready: boolean;
  createDialogOpen: boolean;
  /** Bumped when the Room tool picks a room, so the inspector focuses its name. */
  roomNameFocus: number | null;
  /**
   * Plans can be looked at but not changed: touch-only phones (see
   * `readOnlyQuery` in shell/phone.ts). The brief, the plot and switching
   * plans still work.
   */
  readOnly: boolean;
}

export interface EditorStores {
  documents: StoreApi<DocumentState>;
  session: StoreApi<SessionState>;
  project: StoreApi<ProjectState>;
}

const now = () => new Date().toISOString();

/** Splits a project into the active plan's history and parked histories for the rest. */
function projectState(project: ProjectDocument, revision: number): { project: ProjectState; active: PlanDocument } {
  const active = project.plans.find((p) => p.id === project.activePlanId) ?? project.plans[0];
  const parked: Record<Id, History> = {};
  for (const plan of project.plans) if (plan.id !== active.id) parked[plan.id] = createHistory(plan.document);
  return {
    active: active.document,
    project: {
      id: project.id,
      name: project.name,
      brief: project.brief,
      details: project.details,
      appearance: project.appearance,
      sizing: project.sizing,
      site: project.site,
      plans: project.plans.map(({ id, label, parentId, origin, scope, createdAt }) => ({ id, label, parentId, origin, scope, createdAt })),
      activePlanId: active.id,
      parked,
      versions: project.versions ?? [],
      revision,
    },
  };
}

export function createEditorStores(initial: PlanDocument | ProjectDocument): EditorStores {
  const start = "format" in initial ? initial : projectFromPlan(initial, { now: now() });
  const { project: initialProject, active } = projectState(start, 0);
  const project = createStore<ProjectState>(() => initialProject);
  const documents = createStore<DocumentState>(() => ({
    history: createHistory(active),
    preview: null,
    staged: null,
    notice: null,
    revision: 0,
  }));
  const session = createStore<SessionState>(() => ({
    activeLevelId: null,
    mode: "plan",
    chatFolded: null,
    outsideChat: false,
    workspace: "design",
    designView: "plan",
    view: "plan",
    viewChosen: false,
    show3d: false,
    variations: null,
    comparePlans: null,
    view3d: DEFAULT_VIEW3D,
    site: DEFAULT_SITE_UI,
    tool: "select",
    erased: [],
    renderOpen: false,
    cameraPick: null,
    cameraSpots: [],
    selection: null,
    hover: null,
    viewport: DEFAULT_VIEWPORT,
    viewportFitted: false,
    fitScale: null,
    settings: {
      snapEnabled: true,
      gridVisible: true,
      gridSize: 0.1,
      internalThickness: DEFAULT_HOUSE.internalThickness,
      door: { ...DOOR_PRESET },
      window: { ...WINDOW_PRESET },
      furniture: { kind: "sofa_3", rotation: 0 },
      stairs: { shape: "straight", turn: "right", rotation: 0, width: STAIR_PRESET.width, going: STAIR_PRESET.going },
    },
    cursor: null,
    snap: null,
    guides: [],
    wallDraft: null,
    openingDraft: null,
    furnitureDraft: null,
    stairsDraft: null,
    outlineDraft: null,
    outlineConfirm: null,
    furnishDialog: null,
    designInside: null,
    panning: false,
    drag: null,
    panels: { inspectorCollapsed: false, layersOpen: false, inspectorTab: null },
    // The AI Designer starts folded away, so the plan has the room; asking for anything opens it.
    designer: { status: "idle", lastResult: null, focusPlanId: null, panelOpen: false, chat: [], ai: "unknown", generation: null },
    ready: false,
    createDialogOpen: false,
    roomNameFocus: null,
    readOnly: false,
  }));
  return { documents, session, project };
}

/** The whole project as saved and exported: every plan's committed document. */
export function projectDocument({ documents, project }: Pick<EditorStores, "documents" | "project">): ProjectDocument {
  const p = project.getState();
  const present = documents.getState().history.present;
  return {
    format: PROJECT_FORMAT,
    schemaVersion: PROJECT_SCHEMA_VERSION,
    id: p.id,
    name: p.name,
    brief: p.brief,
    ...(p.details ? { details: p.details } : {}),
    ...(p.appearance ? { appearance: p.appearance } : {}),
    ...(p.sizing ? { sizing: p.sizing } : {}),
    ...(p.site ? { site: p.site } : {}),
    activePlanId: p.activePlanId,
    plans: p.plans.map((meta) => ({ ...meta, document: meta.id === p.activePlanId ? present : p.parked[meta.id].present })),
    ...(p.versions.length ? { versions: p.versions } : {}),
  };
}

/** The floor being edited: the one chosen, if the plan has it, else the ground floor. */
export const activeLevelOf = (doc: PlanDocument, levelId: Id | null): Level => (levelId ? levelById(doc, levelId) : undefined) ?? doc.levels[0];

/** Commands that make something without naming what they act on: they act on the floor being edited. */
const ON_ACTIVE_FLOOR: ReadonlySet<PlanCommand["type"]> = new Set(["addWall", "addFurniture", "createOutline"]);

let noticeCounter = 0;

/**
 * Whether the chat column is folded to a rail: as the user left it, else
 * folded where the house fills the screen (Outside) or the canvas needs all its width (a room's variations, two
 * plans compared, the plan and 3D side by side), or the room you stand in does.
 */
export const chatFolded = (s: Pick<SessionState, "chatFolded" | "outsideChat" | "mode" | "workspace" | "designView" | "show3d" | "view3d">) =>
  s.mode === "exterior" && inRefine(s)
    ? !s.outsideChat
    : (s.chatFolded ?? (insideOf(s) !== null || (s.workspace === "design" && (s.designView === "variations" || (s.designView === "plan" && s.show3d && s.view3d.split)))));

/** Whether a version is what's on show: its plan, and its look when it has one. */
export const versionOnShow = (version: PlanVersion, document: PlanDocument, appearance: Appearance | undefined) =>
  version.document === document && (!version.appearance || sameAppearance(version.appearance, appearance ?? DEFAULT_APPEARANCE));

/** Refine: one plan open, with every part of it editable. */
export const inRefine = (s: Pick<SessionState, "workspace" | "designView">) => s.workspace === "design" && s.designView === "plan";

/**
 * Whether the plan is drawn schematically: the 2D Plan view in Refine and
 * Review, rooms filled by their use. Elsewhere (and in Furnished) the plan
 * shows its floor finishes, furniture and garden.
 */
export const showsSchematic = (s: Pick<SessionState, "workspace" | "designView" | "view">) => s.view === "plan" && (inRefine(s) || s.workspace === "review");

/** Whether the 3D view is on show: in Refine and Review, when chosen. */
export const in3d = (s: Pick<SessionState, "workspace" | "designView" | "show3d">) => s.show3d && (inRefine(s) || s.workspace === "review");

/** Whether the 3D view covers the whole canvas, leaving no plan to work on. */
export const only3d = (s: Pick<SessionState, "workspace" | "designView" | "show3d" | "view3d">) => in3d(s) && !s.view3d.split;

/** The room being stood in, in Inside's 3D view; null anywhere else. */
export const insideOf = (s: Pick<SessionState, "mode" | "workspace" | "designView" | "show3d" | "view3d">): Id | null =>
  s.mode === "interior" && only3d(s) && s.view3d.camera === "interior" ? s.view3d.interiorRoomId : null;

/** Whether the plan on show can be changed now: in Refine, with the plan in view, on a device that edits. */
export const canEditPlan = (s: Pick<SessionState, "workspace" | "designView" | "readOnly" | "show3d" | "view3d">) => !s.readOnly && inRefine(s) && !only3d(s);

/** Whether a plan holds any furniture, on any floor; Refine opens furnished when it does. */
export const hasFurniture = (doc: PlanDocument) => floorsOf(doc).some((l) => Object.keys(l.furniture).length > 0);

/**
 * Editor operations coordinating the document history with session state.
 * Everything here is framework-free so it can run in tests.
 */
export function createEditorActions({ documents, session, project }: EditorStores) {
  const current = () => documents.getState().history.present;

  const notify = (tone: Notice["tone"], message: string, entityIds: Id[] = []) => {
    documents.setState({ notice: { id: ++noticeCounter, tone, message, entityIds } });
  };

  const reportFailure = (result: CommandResult) => {
    if (!result.ok) notify("error", result.issues[0]?.message ?? "That edit isn't valid.", result.issues[0]?.entityIds ?? []);
  };

  /** Says so when a change put a porch, chimney or dormer out of sight behind an extension. */
  const tellHidden = (before: PlanDocument) => {
    const hidden = newlyHidden(before, current());
    if (hidden) notify("info", hidden);
  };

  /**
   * What an edit to the layout leads to, as part of the same step: furniture
   * it left floating or in a doorway is put right, and what it left wrong
   * with the house is said, never refused.
   */
  const tidied = (after: PlanDocument) => {
    const before = current();
    const sameLayout = after.staircases === before.staircases && !!after.basement === !!before.basement && after.levels.length === before.levels.length && floorsOf(after).every((l, i) => {
      const was = floorsOf(before)[i];
      return l.walls === was.walls && l.vertices === was.vertices && l.openings === was.openings && l.rooms === was.rooms;
    });
    return sameLayout ? { document: after, note: "" } : tidyByHand(before, after, `${newIdPrefix()}t`);
  };
  /** Says what an edit led to; what it hid outside comes first. */
  const tellKnockOns = (before: PlanDocument, note: string) => {
    if (note) notify("info", [newlyHidden(before, current()), note, "Undo to take it all back."].filter(Boolean).join(" "));
    else tellHidden(before);
  };

  const activeLevel = () => activeLevelOf(current(), session.getState().activeLevelId);

  /** Drops the selection or hover if the entity is no longer on the floor being edited, and the floor if it's gone. */
  const reconcileSelection = (doc: PlanDocument) => {
    const { activeLevelId } = session.getState();
    if (activeLevelId && !levelById(doc, activeLevelId)) session.setState({ activeLevelId: null });
    const level = activeLevelOf(doc, session.getState().activeLevelId);
    const exists = (s: Selection) =>
      !s ||
      (s.kind === "wall" && !!level.walls[s.id]) ||
      (s.kind === "opening" && !!level.openings[s.id]) ||
      (s.kind === "room" && !!level.rooms[s.id]) ||
      (s.kind === "furniture" && !!level.furniture[s.id]) ||
      (s.kind === "element" && !!level.elements?.[s.id]) ||
      (s.kind === "extension" && !!level.extensions?.[s.id]) ||
      (s.kind === "ground" && !!level.grounds?.[s.id]) ||
      (s.kind === "wing" && !!level.walls[s.id]) ||
      (s.kind === "house" && level.id === s.id) ||
      (s.kind === "stairs" && !!doc.staircases?.[s.id]);
    const { selection, hover } = session.getState();
    if (!exists(selection) || !exists(hover)) {
      session.setState({ selection: exists(selection) ? selection : null, hover: exists(hover) ? hover : null });
    }
  };

  /** Shows a floor; drops anything half-done on the one before. */
  const showLevel = (levelId: Id | null) => {
    if (session.getState().activeLevelId === levelId) return;
    if (documents.getState().preview) documents.setState({ preview: null });
    session.setState({ activeLevelId: levelId, selection: null, hover: null, erased: [], wallDraft: null, openingDraft: null, furnitureDraft: null, stairsDraft: null, outlineDraft: null, snap: null, drag: null });
  };

  /** After undo or redo, shows the floor that changed, and says so. */
  const followChange = (before: PlanDocument, after: PlanDocument, verb: string) => {
    if (floorsOf(after).length < 2) return;
    const changed = changedLevelId(before, after);
    if (!changed || changed === activeLevel().id) return;
    showLevel(changed === after.levels[0].id ? null : changed);
    notify("info", `${verb} on the ${storeyName(floorIndex(after, changed) ?? 0).toLowerCase()}.`);
  };

  const readOnly = () => session.getState().readOnly;
  const READ_ONLY: CommandResult = { ok: false, issues: [{ code: "read-only", message: "Editing works on a computer.", entityIds: [] }] };
  const STAGED: CommandResult = { ok: false, issues: [{ code: "read-only", message: "Apply the option on show, or go back to your plan, to make other changes.", entityIds: [] }] };
  const staged = () => documents.getState().staged;
  const unstage = () => {
    if (documents.getState().staged) documents.setState({ staged: null });
  };

  /** Every plan change lands here (dispatch and gestures); undo and redo check the same gate. */
  const commit = (next: PlanDocument): boolean => {
    if (staged()) return false;
    if (readOnly()) {
      if (documents.getState().preview) documents.setState({ preview: null });
      return false;
    }
    const state = documents.getState();
    lookRedo.length = 0;
    countLooks();
    documents.setState({
      history: pushHistory(state.history, next),
      preview: null,
      revision: state.revision + 1,
    });
    reconcileSelection(next);
    return true;
  };

  const withPrefix = (command: PlanCommand): PlanCommand =>
    command.idPrefix ? command : { ...command, idPrefix: newIdPrefix() };

  /** On a house of several floors, what the command makes goes on the floor being edited. */
  const onActiveFloor = (command: PlanCommand): PlanCommand => {
    if (command.levelId !== undefined || floorsOf(current()).length < 2) return command;
    const creates = ON_ACTIVE_FLOOR.has(command.type) || (command.type === "replaceFurniture" && Array.isArray(command.remove) && command.remove.length === 0);
    return creates ? { ...command, levelId: activeLevel().id } : command;
  };

  /**
   * Switches Refine between the plan and the furnished plan. Leaving the
   * furniture behind drops anything to do with it: the selection, the
   * Furniture tool and the piece it was about to place. `chosen` marks the
   * user's own pick, after which Refine keeps it.
   */
  const setView = (view: PlanView, chosen = false) => {
    const s = session.getState();
    if (chosen && !s.viewChosen) session.setState({ viewChosen: true });
    if (s.view === view) return;
    if (view === "plan") {
      if (documents.getState().preview) documents.setState({ preview: null });
      session.setState({
        view,
        ...(s.selection?.kind === "furniture" ? { selection: null } : {}),
        ...(s.hover?.kind === "furniture" ? { hover: null } : {}),
        ...(s.tool === "furniture" ? { tool: "select" as ToolId } : {}),
        furnitureDraft: null,
      });
    } else session.setState({ view });
  };

  /**
   * Each exterior look change, newest last, with the plan it was made on, so
   * undo in Exterior can tell whether the look or the plan changed last.
   * Session only, like the 3D view's other settings.
   */
  interface LookStep {
    look: Appearance;
    plan: PlanDocument;
    /** For a change to how the house lies on its plot: the site before it. */
    plot?: { site: Site | undefined };
  }
  /** The looks to go back to, and the ones taken back. */
  const lookUndo: LookStep[] = [];
  const lookRedo: LookStep[] = [];
  /** When the roof pitch slider last moved: a pull of it is one step, however many degrees it passes. */
  let pitchMoved = 0;
  function countLooks() {
    const { lookUndoDepth, lookRedoDepth } = session.getState().view3d;
    if (lookUndoDepth === lookUndo.length && lookRedoDepth === lookRedo.length) return;
    session.setState((s) => ({ view3d: { ...s.view3d, lookUndoDepth: lookUndo.length, lookRedoDepth: lookRedo.length } }));
  }
  function forgetLooks() {
    lookUndo.length = 0;
    lookRedo.length = 0;
    countLooks();
  }
  const lookNow = () => project.getState().appearance ?? DEFAULT_APPEARANCE;
  function changeLook(next: (current: Appearance | undefined) => Appearance, pitch = false): boolean {
    const before = lookNow();
    const after = next(before);
    if (sameAppearance(before, after)) return false;
    const plan = documents.getState().history.present;
    const pulling = pitch && Date.now() - pitchMoved < 800 && lookUndo.at(-1)?.plan === plan;
    pitchMoved = pitch ? Date.now() : 0;
    if (!pulling) lookUndo.push({ look: before, plan });
    if (lookUndo.length > 30) lookUndo.shift();
    lookRedo.length = 0;
    project.setState((p) => ({ appearance: after, revision: p.revision + 1 }));
    countLooks();
    return true;
  }
  /** The step that goes the other way from this one, which is about to be put back. */
  const stepBack = (step: LookStep): LookStep => ({ look: lookNow(), plan: step.plan, ...(step.plot ? { plot: { site: project.getState().site } } : {}) });
  const putStep = (step: LookStep) => {
    if (step.plot) project.setState((p) => ({ site: step.plot!.site, revision: p.revision + 1 }));
    else putLook(step.look);
  };
  /** Puts a look back without an undo step of its own (Undo and Redo of a restored version). */
  function putLook(look: Appearance) {
    project.setState((p) => ({ appearance: look, revision: p.revision + 1 }));
  }
  /**
   * Restoring a version can change the plan and the look together. Keyed by
   * the plan it restored, so Undo and Redo of that one step take the look
   * back and forth with the plan.
   */
  const restoredLooks = new WeakMap<PlanDocument, { before: Appearance; after: Appearance }>();
  /** The same for the brief, when a new layout came with a new list of rooms. */
  const changedBriefs = new WeakMap<PlanDocument, { before: HouseBrief; after: HouseBrief }>();
  /** Puts the brief on the other side of an undone or redone step, unless it has been changed since. */
  const stepBrief = (plan: PlanDocument, from: "before" | "after") => {
    const changed = changedBriefs.get(plan);
    if (changed && project.getState().brief === changed[from]) project.setState((p) => ({ brief: changed[from === "after" ? "before" : "after"], revision: p.revision + 1 }));
  };
  /** Commits a floor with its new rooms, shows it and says what's on it. */
  const showFilled = (floor: FilledFloor, did: "Added" | "Filled"): CommandResult => {
    const changed = floor.document !== current();
    if (changed) commit(floor.document);
    const level = levelById(current(), floor.levelId)!;
    showLevel(level.id);
    const name = level.name.toLowerCase();
    if (floor.filled) notify("success", `${did} the ${name}: ${filledText(floor)} Undo to take it back.`);
    else notify("info", did === "Added" ? `Added the ${name}, but there's no space for stairs up to it with rooms round them, so it's empty. Draw its walls, then put in stairs.` : `There's no space for stairs up to the ${name} with rooms round them, so it's still empty.`);
    return { ok: true, document: current(), createdIds: [], changed };
  };
  return {
    current,
    activeLevel,
    notify,
    setView,

    openFurnishDialog(roomIds?: Id[]) {
      session.setState({ furnishDialog: { roomIds } });
    },

    openDesignInside(roomIds?: Id[]) {
      session.setState({ designInside: { roomIds } });
    },

    closeDesignInside() {
      session.setState({ designInside: null });
    },

    closeFurnishDialog() {
      session.setState({ furnishDialog: null });
    },

    clearNotice() {
      documents.setState({ notice: null });
    },

    /** Applies and commits a command as one undoable history entry. */
    dispatch(command: PlanCommand): CommandResult {
      const result = applyCommand(current(), withPrefix(onActiveFloor(command)));
      if (!result.ok) {
        reportFailure(result);
        return result;
      }
      const before = current();
      const { document, note } = result.changed && changesLayout(command) ? tidied(result.document) : { document: result.document, note: "" };
      if (result.changed && !commit(document)) return staged() ? STAGED : READ_ONLY;
      if (documents.getState().notice?.tone === "error") documents.setState({ notice: null });
      tellKnockOns(before, note);
      return { ...result, document };
    },

    /** Several commands as one undo step: all of them, or (if one is refused) none. */
    dispatchAll(commands: PlanCommand[]): CommandResult | null {
      let document = current();
      let last: CommandResult | null = null;
      for (const command of commands) {
        const result = applyCommand(document, withPrefix(onActiveFloor(command)));
        if (!result.ok) {
          reportFailure(result);
          return result;
        }
        document = result.document;
        last = result;
      }
      const before = current();
      const { document: settled, note } = commands.some(changesLayout) ? tidied(document) : { document, note: "" };
      if (settled !== before && !commit(settled)) return staged() ? STAGED : READ_ONLY;
      if (note) tellKnockOns(before, note);
      return last && last.ok ? { ...last, document: settled } : last;
    },

    /**
     * Validates a gesture step without committing. Invalid steps keep the
     * last valid preview on screen and record why the step was refused.
     */
    preview(command: PlanCommand): CommandResult {
      if (readOnly()) return READ_ONLY;
      if (staged()) return STAGED;
      const result = applyCommand(current(), onActiveFloor(command));
      const previous = documents.getState().preview;
      if (result.ok) {
        documents.setState({
          preview: { document: result.document, issue: null, changed: result.changed, createdIds: result.createdIds },
        });
      } else {
        documents.setState({
          preview: {
            document: previous?.document ?? current(),
            issue: result.issues[0] ?? null,
            changed: previous?.changed ?? false,
            createdIds: previous?.createdIds ?? [],
          },
        });
      }
      return result;
    },

    /** Commits the previewed state as a single history entry. */
    commitPreview(): boolean {
      const preview = documents.getState().preview;
      if (!preview) return false;
      const committing = preview.changed && preview.document !== current();
      if (preview.issue) notify(committing ? "info" : "error", preview.issue.message, preview.issue.entityIds);
      if (!committing) {
        documents.setState({ preview: null });
        return false;
      }
      const before = current();
      const { document, note } = tidied(preview.document);
      const committed = commit(document);
      if (committed) tellKnockOns(before, preview.issue ? "" : note);
      return committed;
    },

    cancelPreview() {
      if (documents.getState().preview) documents.setState({ preview: null });
    },

    undo(): boolean {
      const state = documents.getState();
      // Undo first leaves an option on show, which was never part of the plan.
      if (state.staged) {
        unstage();
        return true;
      }
      if (readOnly() || state.preview || state.history.past.length === 0) return false;
      const history = undoHistory(state.history);
      const restored = restoredLooks.get(state.history.present);
      if (restored && sameAppearance(lookNow(), restored.after)) putLook(restored.before);
      stepBrief(state.history.present, "after");
      documents.setState({ history, revision: state.revision + 1, notice: null });
      reconcileSelection(history.present);
      followChange(state.history.present, history.present, "Undone");
      return true;
    },

    redo(): boolean {
      const state = documents.getState();
      if (readOnly() || state.preview || state.staged || state.history.future.length === 0) return false;
      const history = redoHistory(state.history);
      const restored = restoredLooks.get(history.present);
      if (restored && sameAppearance(lookNow(), restored.before)) putLook(restored.after);
      stepBrief(history.present, "before");
      documents.setState({ history, revision: state.revision + 1, notice: null });
      reconcileSelection(history.present);
      followChange(state.history.present, history.present, "Redone");
      return true;
    },

    /** Shows and edits another floor (null is the ground floor). Looking works on phones too. */
    setActiveLevel(levelId: Id | null) {
      const doc = current();
      const target = levelId ? levelById(doc, levelId) : undefined;
      showLevel(!target || target.id === doc.levels[0].id ? null : target.id);
    },

    /**
     * Adds a floor on top, over the whole of the one below, and shows it:
     * with rooms, furniture and stairs up to it, as one change you can undo,
     * or bare when `empty` is asked for (or no rooms fit).
     */
    addFloor({ empty = false }: { empty?: boolean } = {}): CommandResult {
      if (empty) {
        const result = this.dispatch({ type: "addLevel" });
        if (result.ok && result.changed) {
          const added = result.document.levels[result.document.levels.length - 1];
          showLevel(added.id);
          notify("success", `Added the ${added.name.toLowerCase()}. Draw its walls, then put in stairs.`);
        }
        return result;
      }
      if (staged()) return STAGED;
      if (readOnly()) return READ_ONLY;
      const added = addFilledFloor(current(), newIdPrefix());
      if (!added.ok) {
        const refused: CommandResult = { ok: false, issues: added.issues };
        reportFailure(refused);
        return refused;
      }
      return showFilled(added, "Added");
    },

    /** Gives an extension this many storeys, with rooms up there that the landing leads to, as one change you can undo. */
    raiseExtension(id: Id, storeys: number): CommandResult {
      if (staged()) return STAGED;
      if (readOnly()) return READ_ONLY;
      const doc = current();
      const x = extensionStoreys(doc, id);
      if (!x.length || x.length === storeys) return { ok: true, document: doc, createdIds: [], changed: false };
      // A flat roof suits an extension lower than the house; one that reaches the top takes after the house's own.
      const house = project.getState().appearance?.roofForm;
      const full = storeys === doc.levels.length && storeys > x.length && x[0].extension.roof.form === "flat" && house && house !== "flat";
      const raised = raiseExtension(doc, id, storeys, newIdPrefix(), full ? { roof: { form: house } } : {});
      if (!raised.ok) {
        const refused: CommandResult = { ok: false, issues: raised.issues };
        reportFailure(refused);
        return refused;
      }
      commit(raised.document);
      notify("success", storeys > x.length ? `Added a storey. ${raised.text} Undo to take it back.` : "Took the top storey off the extension. Undo to put it back.");
      return { ok: true, document: current(), createdIds: [], changed: true };
    },

    /** Digs a basement with stairs down to it and the rooms asked for (or the usual ones), as one change you can undo, and shows it. */
    addBasement(rooms: readonly BasementRoom[] = []): CommandResult {
      if (staged()) return STAGED;
      if (readOnly()) return READ_ONLY;
      const added = addFilledBasement(current(), newIdPrefix(), rooms.length ? { rooms } : {});
      if (!added.ok) {
        const refused: CommandResult = { ok: false, issues: added.issues };
        reportFailure(refused);
        return refused;
      }
      commit(added.document);
      showLevel(added.levelId);
      const missing = added.missing.length ? ` There was no space for: ${added.missing.map((r) => BASEMENT_ROOM_NAME[r].toLowerCase()).join(", ")}.` : "";
      if (added.filled) notify("success", `${basementText(added)}${missing} Undo to take it back.`);
      else notify("info", "Added the basement, but there's no space for stairs down to it, so it's empty. Draw its walls, then put in stairs.");
      return { ok: true, document: current(), createdIds: [], changed: true };
    },

    /** Lays out rooms and stairs on the top floor when it's still bare, as one change you can undo. */
    fillFloor(): CommandResult {
      if (staged()) return STAGED;
      if (readOnly()) return READ_ONLY;
      const plan = current();
      return showFilled(fillTopFloor(plan, newIdPrefix()), "Filled");
    },

    /** Lays the rooms asked for out inside the house's own outline while it's still bare, as one change you can undo. */
    fillHouse(): CommandResult {
      if (staged()) return STAGED;
      if (readOnly()) return READ_ONLY;
      const plan = current();
      const brief = project.getState().brief;
      const result = layoutsInside(plan, brief, { count: 1, idPrefix: newIdPrefix() });
      const [first] = result.candidates;
      if (!first) {
        const refused: CommandResult = { ok: false, issues: [{ code: "invalid-value", message: result.issues[0]?.message ?? "These rooms don't fit in this outline.", entityIds: [] }] };
        reportFailure(refused);
        return refused;
      }
      const filled = this.dispatch({ type: "replaceDocument", document: { ...first.document, id: plan.id, name: plan.name } });
      if (filled.ok) notify("success", `Laid out ${Object.keys(first.document.levels[0].rooms).length} rooms inside your outline. Change how many of each on the Rooms page.`);
      return filled;
    },

    /** Moves stairs standing in a living space to the hall, as one change you can undo, and shows the floor they go up from. */
    moveStairsToHall(): CommandResult {
      if (staged()) return STAGED;
      if (readOnly()) return READ_ONLY;
      const plan = current();
      const moved = moveStairsToHall(plan, newIdPrefix());
      if (!moved.ok) {
        const refused: CommandResult = { ok: false, issues: [{ code: "invalid-value", message: moved.reason, entityIds: [] }] };
        reportFailure(refused);
        return refused;
      }
      commit(moved.document);
      const [below, top] = moved.document.levels.slice(-2);
      showLevel(below.id === moved.document.levels[0].id ? null : below.id);
      notify("success", `${movedStairsText(moved, top.name.toLowerCase())} Undo to take it back.`);
      return { ok: true, document: current(), createdIds: [], changed: true };
    },

    /** Removes a floor and what's on it, as one change you can undo. */
    removeFloor(levelId: Id): CommandResult {
      const name = levelById(current(), levelId)?.name;
      const result = this.dispatch({ type: "removeLevel", levelId });
      if (result.ok && result.changed) notify("success", `Removed the ${(name ?? "floor").toLowerCase()}. Undo to bring it back.`);
      return result;
    },

    /** Starts a new single-plan project from a document, without an undo entry. */
    load(doc: PlanDocument) {
      this.loadProject(projectFromPlan(doc, { now: now(), brief: project.getState().brief }));
    },

    /** Replaces the whole project (startup, opening a project file, recovery). Not undoable. */
    loadProject(next: ProjectDocument) {
      const { project: state, active } = projectState(next, project.getState().revision + 1);
      project.setState(state, true);
      // The looks before were another house's.
      forgetLooks();
      documents.setState((s) => ({ history: createHistory(active), preview: null, staged: null, revision: s.revision + 1 }));
      session.setState({ activeLevelId: null, selection: null, hover: null, erased: [], wallDraft: null, openingDraft: null, furnitureDraft: null, stairsDraft: null, snap: null, drag: null });
    },

    renameProject(name: string): true | string {
      const trimmed = name.trim();
      if (!trimmed) return "Project name can't be empty.";
      if (trimmed.length > 200) return "Project name must be at most 200 characters.";
      if (trimmed !== project.getState().name) project.setState((p) => ({ name: trimmed, revision: p.revision + 1 }));
      return true;
    },

    setBrief(brief: HouseBrief) {
      const next = normaliseBrief(brief);
      if (JSON.stringify(next) !== JSON.stringify(project.getState().brief)) {
        project.setState((p) => ({ brief: next, revision: p.revision + 1 }));
      }
    },

    /** Makes another plan the one being edited. Each plan keeps its own undo history. */
    switchPlan(planId: Id): boolean {
      const p = project.getState();
      if (planId === p.activePlanId || !p.parked[planId]) return false;
      const state = documents.getState();
      const parked = { ...p.parked, [p.activePlanId]: state.history };
      const history = parked[planId];
      delete parked[planId];
      // The same floor of the other plan, if it has one.
      const floor = floorIndex(state.history.present, activeLevel().id) ?? 0;
      const sameFloor = floor ? floorAt(history.present, floor)?.id : undefined;
      project.setState({ activePlanId: planId, parked, revision: p.revision + 1 });
      documents.setState({ history, preview: null, staged: null, revision: state.revision + 1, notice: null });
      session.setState({ activeLevelId: sameFloor ?? null, selection: null, hover: null, erased: [], wallDraft: null, openingDraft: null, furnitureDraft: null, stairsDraft: null, snap: null, drag: null });
      return true;
    },

    /**
     * Adds plans next to the existing ones, never replacing any. The first
     * added plan becomes active unless `activate` is false.
     */
    addPlans(entries: Array<{ meta: Omit<PlanVariantMeta, "id" | "label" | "createdAt">; document: PlanDocument; label?: string }>, activate = true): Id[] {
      const p = project.getState();
      if (p.plans.length + entries.length > MAX_PLANS) {
        notify("error", `A project can hold up to ${MAX_PLANS} plans. Delete some variations first.`);
        return [];
      }
      const labels = p.plans.map((plan) => plan.label);
      const ids = new Set([...p.plans.map((plan) => plan.id)]);
      const added: PlanVariantMeta[] = [];
      const parked = { ...p.parked };
      for (const entry of entries) {
        let id = entry.document.id;
        while (ids.has(id)) id = `${entry.document.id}-${newIdPrefix()}`;
        ids.add(id);
        const label = entry.label ?? nextPlanLabel(labels);
        labels.push(label);
        added.push({ ...entry.meta, id, label, createdAt: now() });
        parked[id] = createHistory(entry.document.id === id ? entry.document : { ...entry.document, id });
      }
      project.setState({ plans: [...p.plans, ...added], parked, revision: p.revision + 1 });
      if (activate && added[0]) this.switchPlan(added[0].id);
      return added.map((a) => a.id);
    },

    /**
     * Saves the design as a version: the plan being edited and the house's
     * look (roof, frames, door, walls). Nothing is saved when both are the
     * same as the latest version's. The oldest version goes once there are too many.
     */
    saveVersion(label: string): PlanVersion | null {
      const p = project.getState();
      const document = documents.getState().history.present;
      const appearance = lookNow();
      const latest = p.versions.filter((v) => v.planId === p.activePlanId).at(-1);
      if (latest && versionOnShow(latest, document, appearance)) return null;
      const name = label.trim().replace(/\s+/g, " ").slice(0, 80) || "Saved version";
      const version: PlanVersion = { id: `version-${newIdPrefix()}`, planId: p.activePlanId, label: name, createdAt: now(), document, appearance };
      const versions = [...p.versions, version];
      project.setState({ versions: versions.slice(Math.max(0, versions.length - MAX_VERSIONS)), revision: p.revision + 1 });
      return version;
    },

    /**
     * Brings a saved version back, plan and look, opening its plan first if
     * another is open. A plan change is one step for Undo, which takes the
     * look back with it; a version that differs only in its look is one step
     * for Undo look. Versions saved before the look was kept leave it as it is.
     */
    restoreVersion(versionId: Id): boolean {
      const version = project.getState().versions.find((v) => v.id === versionId);
      if (!version) return false;
      if (version.planId !== project.getState().activePlanId) this.switchPlan(version.planId);
      const before = lookNow();
      const look = version.appearance;
      if (documents.getState().history.present === version.document) {
        if (look) changeLook(() => look);
        return true;
      }
      const result = this.dispatch({ type: "replaceDocument", document: version.document });
      if (!result.ok) return false;
      if (look && !sameAppearance(before, look)) {
        putLook(look);
        restoredLooks.set(documents.getState().history.present, { before, after: look });
      }
      return true;
    },

    deleteVersion(versionId: Id) {
      const p = project.getState();
      if (!p.versions.some((v) => v.id === versionId)) return;
      project.setState({ versions: p.versions.filter((v) => v.id !== versionId), revision: p.revision + 1 });
    },

    /** "+ Variation": copies a plan (the active one by default) as a new plan derived from it. */
    duplicatePlan(planId?: Id, activate = true): Id | null {
      const p = project.getState();
      const from = planId ?? p.activePlanId;
      const source = from === p.activePlanId ? documents.getState().history.present : p.parked[from]?.present;
      if (!source) return null;
      const [id] = this.addPlans(
        [{ meta: { parentId: from, origin: { kind: "user" }, scope: { kind: "plan" } }, document: { ...source, id: `${from}-v${newIdPrefix()}` } }],
        activate,
      );
      return id ?? null;
    },

    /** A plan's committed document, whether or not it is the one being edited. */
    planDocument(planId: Id): PlanDocument | null {
      const p = project.getState();
      return planId === p.activePlanId ? documents.getState().history.present : (p.parked[planId]?.present ?? null);
    },

    /** Whether a plan has been edited since it was created or loaded. */
    planEdited(planId: Id): boolean {
      const p = project.getState();
      return planId === p.activePlanId ? documents.getState().history.past.length > 0 : (p.parked[planId]?.past.length ?? 0) > 0;
    },

    renamePlan(planId: Id, label: string): true | string {
      const trimmed = label.trim();
      if (!trimmed || trimmed.length > 60) return "Use 1–60 characters.";
      project.setState((p) => ({ plans: p.plans.map((plan) => (plan.id === planId ? { ...plan, label: trimmed } : plan)), revision: p.revision + 1 }));
      return true;
    },

    /** Removes a plan. The last plan can't be deleted; children are re-parented to its parent. */
    deletePlan(planId: Id): boolean {
      const p = project.getState();
      const target = p.plans.find((plan) => plan.id === planId);
      if (!target || p.plans.length <= 1) return false;
      if (planId === p.activePlanId) {
        const index = p.plans.indexOf(target);
        const fallback = p.plans.find((plan) => plan.id === target.parentId) ?? p.plans[index === 0 ? 1 : index - 1];
        this.switchPlan(fallback.id);
      }
      const q = project.getState();
      const parked = { ...q.parked };
      delete parked[planId];
      project.setState({
        plans: q.plans.filter((plan) => plan.id !== planId).map((plan) => (plan.parentId === planId ? { ...plan, parentId: target.parentId } : plan)),
        parked,
        versions: q.versions.filter((v) => v.planId !== planId),
        revision: q.revision + 1,
      });
      return true;
    },

    /** Selects something on the plan. Furniture shows only when furnished, so picking a piece shows it. */
    select(selection: Selection) {
      if (selection?.kind === "furniture") setView("furnished");
      session.setState({ selection });
    },

    /** The rooms brushed with Erase. */
    setErased(erased: Id[]) {
      session.setState({ erased });
    },

    /** Opens or closes the Furnish & Render panel. */
    setRenderOpen(renderOpen: boolean) {
      session.setState({ renderOpen });
    },

    setTool(tool: ToolId) {
      // Only Refine edits; elsewhere the plan is for looking at, as it is while an option is on show.
      if (tool !== "select" && (!canEditPlan(session.getState()) || staged())) return;
      if (documents.getState().preview) documents.setState({ preview: null });
      // Furniture is placed where it can be seen.
      if (tool === "furniture") setView("furnished");
      session.setState({ tool, erased: [], wallDraft: null, openingDraft: null, furnitureDraft: null, stairsDraft: null, outlineDraft: null, snap: null, hover: null });
    },

    /** Touch-only phones look but don't edit. Turning it on drops any gesture in progress. */
    setReadOnly(on: boolean) {
      if (session.getState().readOnly === on) return;
      if (!on) return session.setState({ readOnly: false });
      if (documents.getState().preview) documents.setState({ preview: null });
      session.setState({ readOnly: true, tool: "select", drag: null, wallDraft: null, openingDraft: null, furnitureDraft: null, stairsDraft: null, outlineDraft: null, snap: null });
    },

    /** Which workspace tab is open. Only the tab: shell/tools.ts `openMode` also sets up the canvas for it. */
    setMode(mode: Mode) {
      const s = session.getState();
      if (s.mode === mode) return;
      // What's on the outside of the house and in the garden is picked only in Exterior.
      session.setState({ mode, ...(s.selection && ["element", "extension", "wing", "ground"].includes(s.selection.kind) ? { selection: null } : {}) });
    },

    setWorkspace(workspace: Workspace) {
      const s = session.getState();
      if (s.workspace === workspace) return;
      if (documents.getState().preview) documents.setState({ preview: null });
      unstage();
      // A room stays picked going to Review (whose plan picks rooms); Refine keeps anything.
      const keep = !!s.selection && (workspace === "design" || (workspace === "review" && s.selection.kind === "room"));
      session.setState({
        workspace,
        // Exterior and Interior work on an open plan; any other step is part of Plan.
        mode: "plan",
        // Designs opens on the side-by-side comparison.
        designView: "board",
        variations: null,
        comparePlans: null,
        tool: "select",
        selection: keep ? s.selection : null,
        hover: null,
        wallDraft: null,
        openingDraft: null,
        furnitureDraft: null,
        stairsDraft: null,
        outlineDraft: null,
        snap: null,
        drag: null,
      });
    },

    setDesignView(designView: DesignView) {
      if (documents.getState().preview) documents.setState({ preview: null });
      if (designView !== "plan") unstage();
      session.setState({
        designView,
        ...(designView !== "plan" ? { mode: "plan" as Mode } : {}),
        hover: null,
        wallDraft: null,
        openingDraft: null,
        furnitureDraft: null,
        stairsDraft: null,
        snap: null,
        drag: null,
        ...(designView !== "variations" ? { variations: null } : { tool: "select" as ToolId }),
        ...(designView !== "compare" ? { comparePlans: null } : { tool: "select" as ToolId, selection: null }),
        ...(designView === "board" ? { selection: null, tool: "select" as ToolId } : {}),
      });
    },

    /** Shows an option on the plan without changing the plan (see Staged). */
    stage(next: Omit<Staged, "peek">) {
      if (documents.getState().preview) documents.setState({ preview: null });
      documents.setState({ staged: { ...next, peek: false } });
    },

    /** Back to the plan as it is. */
    unstage,

    /** "Hold to compare": the plan as it is while held, the option again on release. */
    peekStaged(peek: boolean) {
      const s = documents.getState().staged;
      if (s && s.peek !== peek) documents.setState({ staged: { ...s, peek } });
    },

    setView3d(patch: Partial<View3DState>) {
      session.setState((s) => ({ view3d: { ...s.view3d, ...patch } }));
    },

    setSiteUi(patch: Partial<SiteUiState>) {
      session.setState((s) => ({ site: { ...s.site, ...patch } }));
    },

    /** Shows the house in 3D, or the plan again. Covering the plan drops any tool or gesture in progress. */
    setShow3d(show3d: boolean) {
      const s = session.getState();
      if (s.show3d === show3d) return;
      if (show3d && !s.view3d.split) {
        if (documents.getState().preview) documents.setState({ preview: null });
        session.setState({ show3d, tool: "select", hover: null, drag: null, wallDraft: null, openingDraft: null, furnitureDraft: null, stairsDraft: null, outlineDraft: null, snap: null });
      } else session.setState({ show3d });
    },

    /**
     * Puts a whole new plan in place of this one and, when it was made for a
     * different list of rooms, the brief with it: one step, which Undo and
     * Redo take both ways together.
     */
    replaceDesign(document: PlanDocument, brief?: HouseBrief): CommandResult {
      const result = this.dispatch({ type: "replaceDocument", document });
      if (!result.ok || !brief) return result;
      const before = project.getState().brief;
      this.setBrief(brief);
      const after = project.getState().brief;
      if (after !== before) changedBriefs.set(current(), { before, after });
      return result;
    },

    /** Switches between sizing houses from the rooms and using the user's own house. */
    setSizing(sizing: Sizing | undefined) {
      project.setState((p) => ({ sizing, revision: p.revision + 1 }));
    },

    /** The plot, its gaps and north. */
    setSite(site: Site | undefined) {
      project.setState((p) => ({ site, revision: p.revision + 1 }));
    },

    /** The house turned on its plot, or its street, garden or boundaries moved: one step that `undoOutside` takes back. */
    setPlace(site: Site) {
      const before = project.getState().site;
      if (readOnly() || JSON.stringify(before) === JSON.stringify(site)) return;
      pitchMoved = 0;
      lookUndo.push({ look: lookNow(), plan: documents.getState().history.present, plot: { site: before } });
      if (lookUndo.length > 30) lookUndo.shift();
      lookRedo.length = 0;
      this.setSite(site);
      countLooks();
    },

    setAppearance(patch: Partial<Appearance>) {
      project.setState((p) => ({ appearance: { ...DEFAULT_APPEARANCE, ...p.appearance, ...patch }, revision: p.revision + 1 }));
    },

    /**
     * Puts on a whole look (one the assistant made), as one step that `undoLook`
     * takes back; `withPlan` makes it part of the plan change just made, so one
     * undo takes back both.
     */
    replaceLook(appearance: Appearance, withPlan = false) {
      if (!withPlan) return void changeLook(() => appearance);
      const before = lookNow();
      if (sameAppearance(before, appearance)) return;
      putLook(appearance);
      restoredLooks.set(documents.getState().history.present, { before, after: appearance });
    },

    /**
     * Puts a whole style on the house as one step: its look, and what it builds
     * (a portico, a balcony), in place of what the last style built.
     */
    applyExteriorPreset(id: ExteriorPresetId) {
      if (readOnly()) return;
      const plan = current();
      const styled = restyleHouse(plan, project.getState().appearance, id, newIdPrefix());
      if (styled.document === plan || !commit(styled.document)) return void changeLook(() => styled.appearance);
      this.replaceLook(styled.appearance, true);
    },

    /** A validated exterior edit (roof shape and finish stay consistent, pitch stays in range); one step for `undoLook`. */
    setExterior(change: ExteriorChange) {
      changeLook((a) => setExteriorAppearance(a, change), Object.keys(change).join() === "roofPitch");
    },

    /** Takes back the last exterior change. False when there is none. */
    undoLook(): boolean {
      const step = lookUndo.pop();
      if (!step) return false;
      pitchMoved = 0;
      lookRedo.push(stepBack(step));
      putStep(step);
      countLooks();
      return true;
    },

    /** Puts the last exterior change taken back on again. False when there is none. */
    redoLook(): boolean {
      const step = lookRedo.pop();
      if (!step) return false;
      lookUndo.push(stepBack(step));
      putStep(step);
      countLooks();
      return true;
    },

    /**
     * Undo in Exterior, where both the plan (a porch, a storey) and the look
     * (a roof colour, a style) are changed: takes back whichever came last.
     */
    undoOutside(): boolean {
      const { past } = documents.getState().history;
      const look = lookUndo.at(-1);
      if (documents.getState().staged || !look) return this.undo();
      // The plan has changed since the look did when the look's plan is behind this one.
      return past.includes(look.plan) ? this.undo() : this.undoLook();
    },

    /** Puts back what `undoOutside` took away, in the order it was done. */
    redoOutside(): boolean {
      const { future } = documents.getState().history;
      const look = lookRedo.at(-1);
      if (!look) return this.redo();
      return future.includes(look.plan) ? this.redo() : this.redoLook();
    },

    /** Sets every wall on a floor (the ground floor by default) and its ceiling height, as one undoable step; floors above restack. */
    setWallHeights(height: number, levelId?: Id): CommandResult {
      return this.dispatch({ type: "updateLevel", wallHeight: height, ...(levelId ? { levelId } : {}) });
    },

    /** Picks what the Furniture tool places and switches to it. */
    chooseFurniture(kind: FurnitureKind, design?: string) {
      session.setState((s) => ({ settings: { ...s.settings, furniture: { rotation: s.settings.furniture.rotation, kind, ...(design ? { design } : {}) } } }));
      this.setTool("furniture");
    },

    /** Turns a piece of furniture a quarter turn about its centre: clockwise (−1) or counterclockwise (+1). */
    rotateFurniture(furnitureId: Id, direction: 1 | -1 = -1): CommandResult | null {
      const item = levelOf(current(), furnitureId)?.furniture[furnitureId];
      if (!item) return null;
      return this.dispatch({ type: "updateFurniture", furnitureId, changes: { rotation: turn(item.rotation, direction) } });
    },

    /** Moves a piece of furniture by a small step, one undo entry per nudge. */
    nudgeFurniture(furnitureId: Id, dx: number, dy: number): CommandResult | null {
      const item = levelOf(current(), furnitureId)?.furniture[furnitureId];
      if (!item) return null;
      return this.dispatch({ type: "updateFurniture", furnitureId, changes: { position: { x: item.position.x + dx, y: item.position.y + dy } } });
    },

    /** Copies a piece beside the original and selects the copy. */
    duplicateFurniture(furnitureId: Id): Id | null {
      const level = levelOf(current(), furnitureId);
      const item = level?.furniture[furnitureId];
      if (!level || !item) return null;
      const id = `${newIdPrefix()}-furniture`;
      const result = this.dispatch({ type: "addFurniture", levelId: level.id, item: { ...item, id, position: { x: item.position.x + 0.3, y: item.position.y - 0.3 } } });
      if (!result.ok) return null;
      this.select({ kind: "furniture", id });
      return id;
    },

    /** Lays out every room on the floor being edited again (or only empty rooms), as one undoable step. */
    furnishAll(replace: boolean, quiet = false): number {
      const command = furnishPlanCommand(current(), newIdPrefix(), replace, activeLevel().id);
      if (!command) {
        if (!quiet) notify("info", "Every room already has furniture, or none of them is a kind I can furnish.");
        return 0;
      }
      const result = this.dispatch(command);
      if (!result.ok) return 0;
      setView("furnished");
      const added = command.type === "replaceFurniture" ? command.add.length : 0;
      notify("success", `Placed ${added} piece${added === 1 ? "" : "s"} of furniture. Undo to take them out.`);
      return added;
    },

    /** Lays a room out again from its type, replacing what's in it, as one undoable step. */
    furnishRoom(roomId: Id): boolean {
      const level = levelOf(current(), roomId) ?? activeLevel();
      const result = furnishRoom(level, roomId, newIdPrefix(), { keepOut: levelKeepOut(current(), level.id) });
      if (!result) return false;
      if (!result.items.length) {
        notify("info", result.missing.length ? `${level.rooms[roomId].name} is too small for ${FURNITURE_CATALOG[result.missing[0]].label.toLowerCase()}.` : `I don't have a standard layout for ${level.rooms[roomId].name.toLowerCase()}. Add pieces with the Furniture tool.`);
        return false;
      }
      if (!this.dispatch({ type: "replaceFurniture", levelId: level.id, remove: result.remove, add: result.items }).ok) return false;
      setView("furnished");
      const missing = result.missing.map((k) => FURNITURE_CATALOG[k].label.toLowerCase());
      if (missing.length) notify("info", `There wasn't room for: ${missing.join(", ")}.`);
      return true;
    },

    /** Applies several commands and commits them as one undoable step; nothing changes if any is refused. */
    dispatchBatch(commands: PlanCommand[]): boolean {
      let doc = current();
      for (const command of commands) {
        const result = applyCommand(doc, withPrefix(command));
        if (!result.ok) {
          reportFailure(result);
          return false;
        }
        doc = result.document;
      }
      return doc === current() || commit(doc);
    },

    /**
     * Furnishes rooms in an interior style and records the style on them, replacing what's in them, as one
     * undoable step. `arrangement` picks another layout for the same rooms (0 is the usual one).
     */
    furnishInStyle(style: InteriorStyle, roomIds?: Id[], arrangement = 0): boolean {
      const result = furnishInStyleCommands(current(), { style, roomIds, seed: arrangement, idPrefix: newIdPrefix() });
      if (!result) {
        notify("info", "None of those rooms is a kind I can furnish.");
        return false;
      }
      if (!this.dispatchBatch(result.commands)) return false;
      setView("furnished");
      const missing = result.missing.flatMap((m) => m.kinds.map((k) => FURNITURE_CATALOG[k].label.toLowerCase()));
      notify("success", `Furnished ${result.furnished.length} room${result.furnished.length === 1 ? "" : "s"} in the ${INTERIOR_STYLE_LABEL[style]} style. Undo to put it back.${missing.length ? ` There wasn't room for: ${[...new Set(missing)].join(", ")}.` : ""}`);
      return true;
    },

    /** Removes the furniture in one room, or in every room. */
    clearFurniture(roomId?: Id): boolean {
      const level = (roomId && levelOf(current(), roomId)) || activeLevel();
      const ids = roomId ? furnitureInRoom(level, roomId).map((f) => f.id) : Object.keys(level.furniture);
      if (!ids.length) return false;
      return this.dispatch({ type: "replaceFurniture", levelId: level.id, remove: ids, add: [] }).ok;
    },

    /** Two of the project's plans side by side (designView "compare"); either side can be changed there. */
    comparePlansSideBySide(left: Id, right: Id) {
      this.setDesignView("compare");
      session.setState({ comparePlans: [left, right] });
    },

    setVariations(patch: Partial<VariationsState> | null) {
      session.setState((s) => ({ variations: patch === null ? null : s.variations ? { ...s.variations, ...patch } : (patch as VariationsState) }));
    },

    setDesigner(patch: Partial<DesignerState>) {
      session.setState((s) => ({ designer: { ...s.designer, ...patch } }));
    },

    setPanels(patch: Partial<PanelState>) {
      session.setState((s) => ({ panels: { ...s.panels, ...patch } }));
    },
  };
}

export type EditorActions = ReturnType<typeof createEditorActions>;

/** The plan being worked on: a drag's preview, else the committed document; never an option on show. */
export function workingDocument(state: DocumentState): PlanDocument {
  return state.preview?.document ?? state.history.present;
}

/** The plan as committed, or the option on show over it (what 3D draws: it doesn't follow drags). */
export function committedOrStaged(state: DocumentState): PlanDocument {
  const s = state.staged;
  return s && !s.peek && s.source === state.history.present ? s.document : state.history.present;
}

/** The document currently displayed: an active preview, else an option on show, else the committed document. */
export function displayedDocument(state: DocumentState): PlanDocument {
  if (state.preview) return state.preview.document;
  const s = state.staged;
  return s && !s.peek && s.source === state.history.present ? s.document : state.history.present;
}

/** Autosave watches committed plan edits and project-level changes, nothing else. */
export function projectAutosaveSource(stores: EditorStores) {
  return {
    subscribe(onChange: () => void) {
      const a = stores.documents.subscribe(onChange);
      const b = stores.project.subscribe(onChange);
      return () => {
        a();
        b();
      };
    },
    key: () => [stores.documents.getState().history.present, stores.project.getState().revision] as const,
    snapshot: () => projectDocument(stores),
  };
}
