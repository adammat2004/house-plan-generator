import type { HouseBrief } from "../brief/schema";
import { roomBounds, roomConnections, roomRegion } from "../design/analysis";
import { tasteOf } from "../design/taste";
import { floorIndex, floorsOf, storeyName } from "../plan/levels";
import { gardenSummary } from "./gardenTools";
import { exteriorSummary, frontSide } from "./exteriorTools";
import { insideSummary } from "./roomTools";
import { roomsBeside } from "./sharedWall";
import type { Id, PlanDocument } from "../plan/types";
import type { AgentContext } from "./request";
import { effectiveRoofPitch } from "../project/exterior";
import type { Appearance } from "../project/schema";

const round1 = (v: number) => Math.round(v * 10) / 10;

/**
 * What the model sees of the plan each turn: rooms with ids, uses, sizes and
 * what their doors and windows lead to. No coordinates.
 */
export function planSummary(document: PlanDocument, brief: HouseBrief, selectedRoomId: Id | null = null, context?: AgentContext, appearance?: Appearance) {
  const floors = floorsOf(document).map((level) => ({ level, index: floorIndex(document, level.id)! })).map(({ level, index }) => ({
    floor: storeyName(index),
    levelId: level.id,
    ...(index >= 0 ? { outside: exteriorSummary(level, document) } : {}),
    ...(index === 0 ? { garden: gardenSummary(level) } : {}),
    rooms: Object.values(level.rooms).map((room) => {
      const region = roomRegion(level, room.id);
      const b = roomBounds(level, room.id);
      return {
        id: room.id,
        name: room.name,
        type: room.type,
        areaM2: region ? round1(region.clearArea) : null,
        widthM: b ? round1(b.maxX - b.minX) : null,
        depthM: b ? round1(b.maxY - b.minY) : null,
        ...(room.locked ? { pinned: true } : {}),
        ...insideSummary(level, room.id),
        openings: roomConnections(level, room.id).map((c) => ({
          id: c.openingId,
          kind: c.kind,
          side: c.side,
          widthM: round1(c.width),
          to: c.target.kind === "room" ? c.target.name : c.target.kind,
        })),
        // What could be knocked through to, which doors alone don't tell.
        sharesWallWith: roomsBeside(level, room.id).map((id) => level.rooms[id].name),
      };
    }),
  }));
  const taste = tasteOf(brief, appearance);
  const selected = selectedRoomId ? floors.flatMap((f) => f.rooms).find((r) => r.id === selectedRoomId) : undefined;
  return {
    // The house-wide look that walls without a finish of their own wear, and the roof.
    ...(appearance ? { look: lookSummary(appearance) } : {}),
    // The side of the plan the front of the house is on.
    streetSide: frontSide(document.levels[0]),
    floors,
    selectedRoom: selected ? { id: selected.id, name: selected.name } : null,
    // "This wall", "here": what the user is looking at in the workspace.
    ...(context ? { workingOn: { tab: context.tab, ...(context.focus ? { picked: context.focus } : {}), ...(context.marked ? { markedOnWall: context.marked } : {}) } } : {}),
    // What the user said they like, for the choices they leave to the assistant.
    ...(taste.style || taste.space ? { theyLike: { ...(taste.style ? { interiorStyle: taste.style } : {}), ...(taste.space ? { livingSpaces: taste.space } : {}) } } : {}),
    brief: { bedrooms: brief.bedrooms, bathrooms: brief.bathrooms, storeys: brief.storeys ?? 1, ...(brief.basement ? { basement: true } : {}) },
  };
}

/** The house-wide look in the words the look tools take. */
export function lookSummary(a: Appearance) {
  const form = a.roofForm ?? "flat";
  return {
    walls: a.exterior,
    ...(a.wallColour ? { wallColour: a.wallColour } : {}),
    frames: a.frames,
    frontDoor: a.doorColour ?? "white",
    roof: { form, finish: a.roof, ...(form !== "flat" ? { pitch: effectiveRoofPitch(a) } : {}), ...(form === "gabled" ? { gables: a.gableFacing ?? "longest way" } : {}), ...(a.roofProfile ? { profile: a.roofProfile } : {}), ...(a.eaves ? { eaves: a.eaves } : {}) },
    ...(a.trim ? { trim: a.trim } : {}),
    ...(a.exteriorStyle ? { style: a.exteriorStyle } : {}),
  };
}
