import type { GroundStyle, POOL_SURROUNDS } from "../exterior/catalog";
import type { Circulation, Door, NewElement, NewGround, WallColour, WallFinish, WindowShape, WindowStyle, PorchStyle, ExternalWallPreference, FloorMaterial, FloorTone, Furniture, FurnitureColour, GroundSurface, Id, Opening, PlanDocument, Point2, RoomFittings, RoomInteriorStyle, SectionRoof, RoomType, Staircase, RoomPaint, Window, WorktopMaterial } from "../plan/types";
import type { EnvelopeSide } from "../geometry/outline";

export type IssueCode =
  | "not-found"
  | "invalid-value"
  | "invalid-structure"
  | "unsupported-version"
  | "malformed-file"
  | "zero-length-wall"
  | "non-orthogonal-wall"
  | "wall-overlap"
  | "wall-clash"
  | "duplicate-vertex"
  | "outside-envelope"
  | "envelope-invalid"
  | "envelope-locked"
  | "move-disconnects"
  | "move-collapses-wall"
  | "move-blocked"
  | "shrink-conflict"
  | "opening-out-of-bounds"
  | "opening-crosses-junction"
  | "opening-overlap"
  | "opening-too-tall"
  | "room-unmatched"
  | "room-duplicate"
  | "rear-wall-invalid"
  | "room-pinned"
  | "read-only"
  | "level-limit"
  | "level-overhang"
  | "level-stack"
  | "stairs-blocked"
  | "stairs-invalid"
  | "ground-clash";

/** A structured validation or command failure. */
export interface PlanIssue {
  code: IssueCode;
  message: string;
  entityIds: Id[];
}

export type CommandResult =
  | { ok: true; document: PlanDocument; createdIds: Id[]; changed: boolean }
  | { ok: false; issues: PlanIssue[] };

type OpeningCommon = Pick<Opening, "offset" | "width" | "height">;

export type OpeningChanges = Partial<OpeningCommon> &
  Partial<Pick<Door, "hinge" | "swingSide">> &
  Partial<Pick<Window, "sillHeight">> & {
    wallId?: Id;
    /** Windows: how it's divided; `null` goes back to casement. */
    style?: WindowStyle | null;
    /** Windows: shutters either side; `null` or `false` takes them off. */
    shutters?: boolean | null;
    /** Windows: whether it stands out as a bay; `null` or `false` puts it back in the wall. */
    bay?: boolean | null;
    /** Windows: its outline; `null` goes back to square. */
    shape?: WindowShape | null;
    /** Doors: whether it's a garage door. */
    garage?: boolean | null;
    /** Doors in inside walls: whether it's an opening with no door in it. */
    open?: boolean | null;
  };

/** Edits of a porch, chimney, dormer or balcony. `finish: null` goes back to brick. */
export interface ElementChanges {
  /** Moves it to another outside wall on the same floor; `offset` is then along that wall. */
  wallId?: Id;
  offset?: number;
  width?: number;
  depth?: number;
  roof?: "flat" | "gabled";
  /** Porches only. */
  style?: PorchStyle;
  finish?: WallFinish | null;
  /** Balconies only. */
  balustrade?: "metal" | "glass" | "timber";
}

/** Edits of a patio, driveway or detached garage. */
export interface GroundChanges {
  position?: Point2;
  facing?: EnvelopeSide;
  width?: number;
  depth?: number;
  /** Patios and driveways. */
  surface?: GroundSurface;
  /** Garages, garden rooms and carports. */
  roof?: "gabled" | "hipped" | "flat";
  /** What comes in several sorts: which. */
  style?: GroundStyle;
  /** Pools: what's laid round one. */
  surround?: (typeof POOL_SURROUNDS)[number];
  /** Garages and garden rooms: `null` goes back to the house's own facing. */
  finish?: WallFinish | null;
}

/** An extension as given to `addExtension`: sizes default to a usual garden room, on the outside faces. */
export interface NewExtension {
  id?: Id;
  /** The outside wall of the house, on the ground floor, it stands against. */
  wallId: Id;
  /** From that wall's start (as if no extension split it) to the extension's near outside face. */
  offset: number;
  width?: number;
  depth?: number;
  /** From its top storey's floor to the top of its walls; the floor's ceiling height by default. */
  height?: number;
  /** How many storeys it has, up to as many as the house; one by default. */
  storeys?: number;
  roof?: SectionRoof;
  finish?: WallFinish;
  finishColour?: WallColour;
  /** Copies another extension's size, roof, facings, doors and windows. */
  copyOf?: Id;
}

export type ExtensionChanges = Partial<Pick<NewExtension, "wallId" | "offset" | "width" | "depth" | "height" | "storeys" | "roof">>;

export type RoomFittingChanges = { [K in keyof RoomFittings]?: RoomFittings[K] | null };

/** Room metadata edits. `null` clears an optional program field. */
export interface RoomChanges {
  name?: string;
  type?: RoomType;
  targetArea?: number | null;
  minArea?: number | null;
  maxArea?: number | null;
  floorMaterial?: FloorMaterial | null;
  /** The floor's shade; `null` goes back to the usual oak. */
  floorTone?: FloorTone | null;
  /** Paint on the room's inside walls; `null` clears it. */
  wallColour?: RoomPaint | null;
  /** The room's own interior style; `null` goes back to the project's. */
  interiorStyle?: RoomInteriorStyle | null;
  /** Only the parts given change; `null` for one, or for all of them, goes back to the style's. */
  fittings?: RoomFittingChanges | null;
  externalWall?: ExternalWallPreference | null;
  /** Pins the room; `false` or `null` unpins it. */
  locked?: boolean | null;
  /** What a hall is for; `null` clears it. */
  circulation?: Circulation | null;
}

export type FurnitureChanges = Partial<Pick<Furniture, "position" | "rotation" | "width" | "depth" | "height">> & {
  /** null puts it back to the usual one for the room's style. */
  design?: string | null;
  /** For a piece on a wall: how high its foot is; null for the usual height. */
  elevation?: number | null;
  /** `null` goes back to the style's colour. */
  colour?: FurnitureColour | null;
  /** `null` goes back to the usual worktop. */
  top?: WorktopMaterial | null;
};

/** Stairs edits. `turn: null` goes back to the default (right). */
export type StairChanges = Partial<Pick<Staircase, "foot" | "rotation" | "shape" | "width" | "going" | "fromLevelId" | "toLevelId">> & {
  turn?: Staircase["turn"] | null;
};

/**
 * Optional `idPrefix` lets the caller supply entropy for any IDs a command
 * creates (vertices, rooms after a split). IDs are generated outside the
 * transformation; without a prefix a deterministic, collision-free scheme
 * based on the document's existing IDs is used.
 *
 * `levelId` names the floor a command acts on. Without it, a command acts on
 * the floor holding the wall, opening, room or piece it names, and otherwise
 * on the ground floor.
 */
interface CommandBase {
  idPrefix?: string;
  levelId?: Id;
}

/** For edits that move walls: doors and windows in the way slide along (or narrow) rather than stop the wall. */
interface MovesWalls {
  openingsGiveWay?: boolean;
}

export type PlanCommand = CommandBase &
  (
    | {
        type: "createFootprint";
        width: number;
        depth: number;
        externalThickness: number;
        wallHeight: number;
        name?: string;
      }
    | {
        type: "createOutline";
        /** Outside-face corners of a right-angle outline, in either direction, from any corner. */
        outline: Point2[];
        externalThickness: number;
        wallHeight: number;
        name?: string;
      }
    | ({ type: "resizeFootprint"; width?: number; depth?: number } & MovesWalls)
    | (MovesWalls & {
        type: "moveOutlineEdge";
        wallId: Id;
        /** How far to push the stretch out of the house (negative pulls it in), m. */
        outward: number;
        /** The stretch, measured along the wall from its start like opening offsets; the whole wall by default. */
        from?: number;
        to?: number;
      })
    | { type: "addWall"; wallId?: Id; start: Point2; end: Point2; thickness: number; height?: number }
    | (MovesWalls & {
        type: "moveWall";
        wallId: Id;
        /** Perpendicular displacement: Δy for horizontal walls, Δx for vertical walls. */
        delta: number;
      })
    | {
        type: "moveWallEndpoint";
        wallId: Id;
        end: "start" | "end";
        /** New varying coordinate of that end: x for horizontal walls, y for vertical walls. */
        position: number;
      }
    | {
        /**
         * Steps a stretch of an inside wall back into the room behind it, so
         * the room in front gains a recess. Walls already standing along the
         * recess's sides or back serve as they are; the rest are built.
         */
        type: "recessWall";
        wallId: Id;
        /** The stretch, measured along the wall from its start like opening offsets. */
        from: number;
        to: number;
        /** Where the back of the recess stands: y for horizontal walls, x for vertical ones. */
        line: number;
      }
    | {
        /**
         * Takes out only a stretch of an inside wall, so the rooms either side
         * of it join while the rest of the wall goes on dividing the others.
         */
        type: "openWall";
        wallId: Id;
        /** The stretch, measured along the wall from its start like opening offsets. */
        from: number;
        to: number;
      }
    | { type: "updateWall"; wallId: Id; thickness?: number; height?: number }
    | { type: "deleteWall"; wallId: Id }
    | { type: "addOpening"; opening: Opening }
    | { type: "updateOpening"; openingId: Id; changes: OpeningChanges }
    | { type: "deleteOpening"; openingId: Id }
    | { type: "updateRoom"; roomId: Id; changes: RoomChanges }
    | { type: "addFurniture"; item: Furniture }
    | { type: "updateFurniture"; furnitureId: Id; changes: FurnitureChanges }
    | { type: "deleteFurniture"; furnitureId: Id }
    | { type: "replaceFurniture"; remove: Id[]; add: Furniture[] }
    | { type: "setRearWall"; wallId: Id | null }
    | {
        /** Faces outside walls (all on one floor) with their own finish; `null` goes back to the house's. */
        type: "setWallFinish";
        wallIds: Id[];
        finish: WallFinish | null;
        /** For render and painted brick; `null` or absent means the finish's own colour. */
        colour?: WallColour | null;
      }
    | {
        /** A porch, chimney or dormer on an outside wall. Without an id one is made. */
        type: "addElement";
        element: NewElement;
      }
    | { type: "updateElement"; elementId: Id; changes: ElementChanges }
    | { type: "deleteElement"; elementId: Id }
    | {
        /** A patio, driveway or detached garage in the garden. Without an id one is made. */
        type: "addGround";
        ground: NewGround;
      }
    | { type: "updateGround"; groundId: Id; changes: GroundChanges }
    | { type: "deleteGround"; groundId: Id }
    | {
        /** Draws the garden without the terrace or drive it's otherwise given, or with it again. */
        type: "setBareGarden";
        part: "patio" | "driveway";
        bare: boolean;
      }
    | { type: "addExtension"; extension: NewExtension }
    | {
        /** Moves, resizes or re-roofs an extension; everything on it goes along. */
        type: "updateExtension";
        extensionId: Id;
        changes: ExtensionChanges;
      }
    | { type: "deleteExtension"; extensionId: Id }
    | {
        /** Gives the wing ending in this wall a roof of its own; null puts it back under the house's. */
        type: "setWingRoof";
        wallId: Id;
        roof: SectionRoof | null;
      }
    | {
        /** A new top floor whose outline copies the floor below's, with nothing inside yet. */
        type: "addLevel";
        name?: string;
        /** Ceiling height; the floor below's by default. */
        wallHeight?: number;
        floorThickness?: number;
        /**
         * Builds the outside up too: a window over each window and door of the
         * floor below (same line, same width, a window's own style), and the
         * dormers move up into the new roof.
         */
        lineUp?: boolean;
      }
    | {
        /** A basement under the house, bare: as big as the ground floor, or with this outline (outside faces, plan coordinates), which may run out under the garden. */
        type: "addBasement";
        outline?: Point2[];
        /** Ceiling height; 2.7 m by default. */
        wallHeight?: number;
      }
    | { type: "removeLevel"; levelId: Id }
    | { type: "addStairs"; staircase: Staircase }
    | { type: "updateStairs"; staircaseId: Id; changes: StairChanges }
    | { type: "deleteStairs"; staircaseId: Id }
    | {
        /** Renames the floor, or sets its ceiling height (every wall on it) or the depth of the floor it stands on. */
        type: "updateLevel";
        name?: string;
        wallHeight?: number;
        floorThickness?: number;
      }
    | { type: "renameDocument"; name: string }
    | { type: "replaceDocument"; document: unknown }
  );

export type PlanCommandType = PlanCommand["type"];
