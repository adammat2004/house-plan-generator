import { describe, expect, it } from "vitest";
import { projectFromPlan } from "@/domain/project/schema";
import { createEditorActions, createEditorStores } from "@/editor/state/stores";
import { newHouse } from "../helpers";

const NOW = "2026-12-24T00:00:00Z";
const setup = () => {
  const stores = createEditorStores(projectFromPlan(newHouse(), { now: NOW }));
  const editor = createEditorActions(stores);
  /** What shows from outside: how many storeys, and the front door's colour. */
  const seen = () => [stores.documents.getState().history.present.levels.length, stores.project.getState().appearance?.doorColour ?? null];
  return { stores, editor, seen };
};

describe("undo in Exterior", () => {
  it("takes back plan and look changes in the order they were made, and puts them on again", () => {
    const { editor, seen } = setup();
    editor.setExterior({ doorColour: "red" });
    editor.dispatch({ type: "addLevel", lineUp: true });
    editor.setExterior({ doorColour: "navy" });
    const steps = [seen()];
    while (editor.undoOutside()) steps.push(seen());
    expect(steps.map(([storeys]) => storeys)).toEqual([2, 2, 1, 1]);
    expect(steps.map(([, door]) => door).slice(0, 3)).toEqual(["navy", "red", "red"]);
    const back = [seen()];
    while (editor.redoOutside()) back.push(seen());
    expect(back).toEqual([...steps].reverse());
  });

  it("drops what was taken back once something else is changed", () => {
    const { stores, editor } = setup();
    editor.setExterior({ doorColour: "red" });
    editor.undoOutside();
    expect(stores.session.getState().view3d.lookRedoDepth).toBe(1);
    editor.dispatch({ type: "addLevel", lineUp: true });
    expect(stores.session.getState().view3d.lookRedoDepth).toBe(0);
    expect(editor.redoOutside()).toBe(false);
  });

  it("counts one pull of the pitch slider as one step", () => {
    const { stores, editor } = setup();
    editor.setExterior({ roofForm: "gabled" });
    const before = stores.session.getState().view3d.lookUndoDepth;
    for (const roofPitch of [36, 37, 38, 39]) editor.setExterior({ roofPitch });
    expect(stores.session.getState().view3d.lookUndoDepth).toBe(before + 1);
  });

  it("takes back an assistant's plan and look together", () => {
    const { stores, editor, seen } = setup();
    editor.setExterior({ doorColour: "red" });
    const look = stores.project.getState().appearance!;
    editor.dispatch({ type: "addLevel", lineUp: true });
    editor.replaceLook({ ...look, doorColour: "navy" }, true);
    expect(seen()).toEqual([2, "navy"]);
    editor.undoOutside();
    expect(seen()).toEqual([1, "red"]);
    editor.redoOutside();
    expect(seen()).toEqual([2, "navy"]);
  });

  it("never reaches back into another house", () => {
    const { editor, stores } = setup();
    editor.setExterior({ doorColour: "red" });
    editor.loadProject(projectFromPlan(newHouse(), { now: NOW }));
    expect(stores.session.getState().view3d.lookUndoDepth).toBe(0);
    expect(editor.undoOutside()).toBe(false);
  });
});
