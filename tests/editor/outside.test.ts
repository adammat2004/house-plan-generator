import { describe, expect, it } from "vitest";
import { createPlanDocument } from "@/domain/commands";
import { agentContextOf, facingOf, outsideOf } from "@/editor/state/outside";
import { createEditorActions, createEditorStores } from "@/editor/state/stores";

describe("the outside of the house, as people name it", () => {
  it("turns compass sides into front, back, left and right from the street", () => {
    expect(facingOf("north", "north")).toBe("back");
    expect(facingOf("south", "north")).toBe("front");
    expect(facingOf("east", "north")).toBe("right");
    expect(facingOf("west", "north")).toBe("left");
    expect(facingOf("east", "east")).toBe("back");
    expect(facingOf("south", "east")).toBe("right");
  });

  it("lists a box house's four walls, front first, and tells the assistant which is picked", () => {
    const stores = createEditorStores(createPlanDocument({ id: "p", name: "House" }));
    const editor = createEditorActions(stores);
    editor.dispatch({ type: "createFootprint", width: 8, depth: 10, externalThickness: 0.3, wallHeight: 2.7, name: "House", levelId: stores.documents.getState().history.present.levels[0].id });
    const plan = stores.documents.getState().history.present;
    const [floor] = outsideOf(plan);
    expect(floor.walls.map((w) => w.name)).toEqual(["Front wall", "Left side wall", "Right side wall", "Back wall"]);
    const front = floor.walls[0];
    expect(agentContextOf(plan, "exterior", { kind: "wall", id: front.wallId })).toEqual({
      tab: "exterior",
      focus: { kind: "wall", id: front.wallId, side: front.side, label: "Front wall" },
    });
    expect(agentContextOf(plan, "plan", null)).toEqual({ tab: "plan", focus: null });
  });
});
