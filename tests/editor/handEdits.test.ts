import { describe, expect, it } from "vitest";
import { FURNITURE_CATALOG } from "@/domain/furniture/catalog";
import { createEditorActions, createEditorStores } from "@/editor/state/stores";
import { addWall, apply, level, newHouse, rooms } from "../helpers";

/** A kitchen and a living room with the units on the wall between them. */
function setup() {
  let doc = addWall(newHouse(), "mid", [0.15, 5], [7.85, 5]);
  const [living, kitchen] = rooms(doc);
  doc = apply(doc, { type: "updateRoom", roomId: living.id, changes: { type: "living", name: "Living Room" } });
  doc = apply(doc, { type: "updateRoom", roomId: kitchen.id, changes: { type: "kitchen", name: "Kitchen" } });
  const { width, depth, height } = FURNITURE_CATALOG.kitchen_run;
  doc = apply(doc, { type: "addFurniture", item: { id: "units", kind: "kitchen_run", position: { x: 3, y: 5.05 + depth / 2 }, rotation: 180, width, depth, height } });
  const stores = createEditorStores(doc);
  const actions = createEditorActions(stores);
  return { stores, actions, now: () => stores.documents.getState().history.present, doc };
}

describe("editing the layout by hand", () => {
  it("moves the units off a wall that's deleted, in one undo step, and says so", () => {
    const { stores, actions, now, doc } = setup();
    const result = actions.dispatch({ type: "deleteWall", wallId: "mid" });
    expect(result.ok && result.document).toBe(now());
    expect(level(now()).furniture.units.position).not.toEqual(level(doc).furniture.units.position);
    expect(stores.documents.getState().notice).toMatchObject({ tone: "info", message: expect.stringMatching(/kitchen units were moved.*Undo/) });
    expect(stores.documents.getState().history.past).toHaveLength(1);
    actions.undo();
    expect(now()).toBe(doc);
  });

  it("leaves a piece where someone drags it, wherever that is", () => {
    const { actions, now } = setup();
    actions.dispatch({ type: "updateFurniture", furnitureId: "units", changes: { position: { x: 4, y: 7.5 } } });
    expect(level(now()).furniture.units.position).toEqual({ x: 4, y: 7.5 });
    // Nor does a later edit elsewhere fetch it back.
    actions.dispatch({ type: "updateRoom", roomId: rooms(now())[0].id, changes: { type: "dining" } });
    expect(level(now()).furniture.units.position).toEqual({ x: 4, y: 7.5 });
  });
});
