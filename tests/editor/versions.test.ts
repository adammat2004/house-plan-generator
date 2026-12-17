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
    editor.saveVersion("Kept");
    const saved = JSON.parse(JSON.stringify(projectDocument(stores)));
    const loaded = loadProjectDocument(saved, "now");
    expect(loaded.ok && loaded.project.versions?.map((v) => v.label)).toEqual(["Kept"]);
    saved.versions[0].planId = "missing";
    const orphan = loadProjectDocument(saved, "now");
    expect(orphan.ok && orphan.project.versions).toBeUndefined();
  });

  it("names a version after the request", () => {
    expect(versionLabel("make the kitchen bigger.")).toBe("Make the kitchen bigger");
    expect(versionLabel("x".repeat(10) + " " + "word ".repeat(20)).length).toBeLessThanOrEqual(60);
  });
});
