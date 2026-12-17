import { describe, expect, it } from "vitest";
import { createPlanDocument } from "@/domain/commands";
import { loadProjectDocument, MAX_VERSIONS } from "@/domain/project/schema";
import { versionLabel } from "@/editor/state/assistant";
import { createEditorActions, createEditorStores, projectDocument } from "@/editor/state/stores";

const setup = () => {
  const stores = createEditorStores(createPlanDocument({ id: "p", name: "House" }));
  const editor = createEditorActions(stores);
  editor.dispatch({ type: "createFootprint", width: 8, depth: 10, externalThickness: 0.3, wallHeight: 2.7, name: "House", levelId: stores.documents.getState().history.present.levels[0].id });
  return { stores, editor };
};

describe("versions", () => {
  it("saves the plan as it is, skips a save with nothing new, and restores as one undo step", () => {
    const { stores, editor } = setup();
    const first = editor.saveVersion("First");
    expect(first?.label).toBe("First");
    expect(editor.saveVersion("Again")).toBeNull();
    const saved = stores.documents.getState().history.present;
    editor.dispatch({ type: "renameDocument", name: "Changed" });
    expect(stores.documents.getState().history.present).not.toBe(saved);
    expect(editor.restoreVersion(first!.id)).toBe(true);
    expect(stores.documents.getState().history.present.name).toBe("House");
    editor.undo();
    expect(stores.documents.getState().history.present.name).toBe("Changed");
  });

  it("saves the look with the plan, and brings both back as one undo step", () => {
    const { stores, editor } = setup();
    editor.setExterior({ roofForm: "hipped" });
    editor.setExterior({ roof: "tile", frames: "oak", doorColour: "red" });
    const first = editor.saveVersion("Red door");
    expect(first?.appearance).toMatchObject({ roof: "tile", frames: "oak", doorColour: "red" });
    // A changed look alone is something new to save.
    editor.setExterior({ doorColour: "navy" });
    expect(editor.saveVersion("Navy door")?.appearance?.doorColour).toBe("navy");
    editor.dispatch({ type: "renameDocument", name: "Changed" });
    editor.setExterior({ roof: "zinc", frames: "white" });

    expect(editor.restoreVersion(first!.id)).toBe(true);
    expect(stores.documents.getState().history.present.name).toBe("House");
    expect(stores.project.getState().appearance).toMatchObject({ roof: "tile", frames: "oak", doorColour: "red" });
    editor.undo();
    expect(stores.documents.getState().history.present.name).toBe("Changed");
    expect(stores.project.getState().appearance).toMatchObject({ roof: "zinc", frames: "white", doorColour: "navy" });
    editor.redo();
    expect(stores.project.getState().appearance).toMatchObject({ roof: "tile", frames: "oak", doorColour: "red" });
  });

  it("restores a version that differs only in its look as one step for Undo look", () => {
    const { stores, editor } = setup();
    editor.setExterior({ doorColour: "green" });
    const green = editor.saveVersion("Green door")!;
    editor.setExterior({ doorColour: "yellow" });
    expect(editor.restoreVersion(green.id)).toBe(true);
    expect(stores.project.getState().appearance?.doorColour).toBe("green");
    expect(editor.undoLook()).toBe(true);
    expect(stores.project.getState().appearance?.doorColour).toBe("yellow");
  });

  it("leaves the look alone when restoring a version saved before looks were kept", () => {
    const { stores, editor } = setup();
    const old = editor.saveVersion("Old")!;
    stores.project.setState((p) => ({ versions: p.versions.map((v) => (v.id === old.id ? { ...v, appearance: undefined } : v)) }));
    editor.dispatch({ type: "renameDocument", name: "Changed" });
    editor.setExterior({ doorColour: "black" });
    expect(editor.restoreVersion(old.id)).toBe(true);
    expect(stores.documents.getState().history.present.name).toBe("House");
    expect(stores.project.getState().appearance?.doorColour).toBe("black");
  });

  it("keeps at most the limit, dropping the oldest", () => {
    const { stores, editor } = setup();
    for (let i = 0; i < MAX_VERSIONS + 3; i++) {
      editor.dispatch({ type: "renameDocument", name: `House ${i}` });
      editor.saveVersion(`V${i}`);
    }
    const versions = stores.project.getState().versions;
    expect(versions).toHaveLength(MAX_VERSIONS);
    expect(versions[0].label).toBe("V3");
  });

  it("round-trips through a saved project, and drops versions of plans that are gone", () => {
    const { stores, editor } = setup();
    editor.setExterior({ doorColour: "navy" });
    editor.saveVersion("Kept");
    const saved = JSON.parse(JSON.stringify(projectDocument(stores)));
    const loaded = loadProjectDocument(saved, "now");
    expect(loaded.ok && loaded.project.versions?.map((v) => v.label)).toEqual(["Kept"]);
    expect(loaded.ok && loaded.project.versions?.[0].appearance?.doorColour).toBe("navy");
    saved.versions[0].planId = "missing";
    const orphan = loadProjectDocument(saved, "now");
    expect(orphan.ok && orphan.project.versions).toBeUndefined();
  });

  it("names a version after the request", () => {
    expect(versionLabel("make the kitchen bigger.")).toBe("Make the kitchen bigger");
    expect(versionLabel("x".repeat(10) + " " + "word ".repeat(20)).length).toBeLessThanOrEqual(60);
  });
});
