import { beforeEach, describe, expect, it } from "vitest";
import { analyzeEnvelope } from "@/domain/geometry/envelope";
import { NEW_PROJECT_APPEARANCE, projectFromPlan } from "@/domain/project/schema";
import { exteriorTools } from "@/domain/agent/exteriorTools";
import { checkPart, commitPart, showsOnRoof } from "@/editor/components/workspace/outsideParts";
import { moveDormerIntoView } from "@/editor/components/inspector/ExteriorSection";
import { editor, editorStores } from "@/editor/state/editor";
import { newHouse } from "../helpers";

const sides = () => {
  const env = analyzeEnvelope(editor.current().levels[0]);
  if (!env.ok) throw new Error("no outline");
  return Object.fromEntries((["north", "south", "east", "west"] as const).map((s) => [s, env.info.wallsFacing[s][0]])) as Record<"north" | "south" | "east" | "west", string>;
};
const notice = () => editorStores.documents.getState().notice?.message ?? null;

beforeEach(() => {
  // Wider than it's deep, so a gabled roof has its gable ends east and west.
  editor.loadProject({ ...projectFromPlan(newHouse(12, 9), { now: "2026-12-24T00:00:00Z" }), appearance: { ...NEW_PROJECT_APPEARANCE, roofForm: "gabled" } });
});

describe("dormers only go where they show", () => {
  it("refuses one on a gable end, new or moved, and says why", () => {
    const { south, east } = sides();
    expect(checkPart({ kind: "add", element: "dormer", width: 1.6, spot: { wallId: east, offset: 3 } })).toMatch(/gable end/);
    expect(commitPart({ kind: "add", element: "dormer", width: 1.6, spot: { wallId: south, offset: 3 } })).toBeNull();
    const [id] = Object.keys(editor.current().levels[0].elements!);
    expect(checkPart({ kind: "move", elementId: id, spot: { wallId: east, offset: 3 } })).toMatch(/gable end/);
    expect(checkPart({ kind: "move", elementId: id, spot: { wallId: south, offset: 5 } })).toBeNull();
  });

  it("follows the roof: turning the gables hides one that showed", () => {
    const { south } = sides();
    const at = { wallId: south, offset: 3, width: 1.6 };
    expect(showsOnRoof("dormer", at)).toBe(true);
    editor.setExterior({ gableFacing: "front" });
    expect(showsOnRoof("dormer", at)).toBe(false);
    editor.setExterior({ roofForm: "hipped" });
    expect(showsOnRoof("dormer", at)).toBe(true);
  });

  it("brings one that was already hidden back into view", () => {
    const { east } = sides();
    editor.dispatch({ type: "addElement", element: { kind: "dormer", wallId: east, offset: 3, width: 1.6, roof: "gabled" } });
    const dormer = () => Object.values(editor.current().levels[0].elements!)[0];
    expect(showsOnRoof("dormer", dormer())).toBe(false);
    expect(moveDormerIntoView(dormer())).toBeNull();
    expect(showsOnRoof("dormer", dormer())).toBe(true);
    editor.setExterior({ roofForm: "flat" });
    expect(moveDormerIntoView(dormer())).toMatch(/hipped roof/);
  });

  it("tells the assistant the same", () => {
    const tool = exteriorTools.find((t) => t.name === "add_dormers")!;
    const run = (side: string, roofForm: "gabled" | "hipped" | "flat") =>
      tool.run({ document: editor.current(), idPrefix: "t-", appearance: { ...NEW_PROJECT_APPEARANCE, roofForm }, selectedRoomId: null } as never, { side });
    expect(run("east", "gabled")).toMatchObject({ ok: false, code: "no-slope" });
    expect(run("south", "gabled").ok).toBe(true);
    expect(run("east", "hipped").ok).toBe(true);
    expect(run("south", "flat")).toMatchObject({ ok: false, code: "no-slope" });
  });
});

describe("an extension says what it hides", () => {
  it("names the porch, chimney and dormer it covers, once, and they come back with it gone", () => {
    const { south } = sides();
    editor.dispatch({ type: "addElement", element: { kind: "porch", wallId: south, offset: 5, width: 2, depth: 1.5, roof: "flat" } });
    editor.dispatch({ type: "addElement", element: { kind: "chimney", wallId: south, offset: 7.5, width: 0.9, depth: 0.6 } });
    editor.dispatch({ type: "addElement", element: { kind: "dormer", wallId: south, offset: 5, width: 1.6, roof: "gabled" } });
    editor.dispatch({ type: "addExtension", extension: { id: "x", wallId: south, offset: 4, width: 5, roof: { form: "flat" } } });
    expect(notice()).toMatch(/^The extension hides .*porch.*chimney.*dormer\. They come back/);

    // Pulling it deeper hides nothing more, so it doesn't say it again.
    editorStores.documents.setState({ notice: null });
    editor.dispatch({ type: "updateExtension", extensionId: "x", changes: { depth: 5 } });
    expect(notice()).toBeNull();

    editor.dispatch({ type: "deleteExtension", extensionId: "x" });
    expect(Object.values(editor.current().levels[0].elements ?? {}).map((e) => e.kind).sort()).toEqual(["chimney", "dormer", "porch"]);
  });

  it("says so when one is pulled along in the picture", () => {
    const { south } = sides();
    editor.dispatch({ type: "addExtension", extension: { id: "x", wallId: south, offset: 0.5, width: 3, roof: { form: "flat" } } });
    const host = editor.current().levels[0].extensions!.x;
    expect(host.covered?.elements ?? []).toEqual([]);
    const wall = analyzeEnvelope(editor.current().levels[0]);
    const beyond = wall.ok ? wall.info.wallsFacing.south.filter((id) => id !== host.frontWallId).sort((a, b) => wall.info.edges.find((e) => e.wallId === b)!.axis.length - wall.info.edges.find((e) => e.wallId === a)!.axis.length)[0] : "";
    editor.dispatch({ type: "addElement", element: { kind: "porch", wallId: beyond, offset: 3, width: 2, depth: 1.5, roof: "flat" } });
    editor.preview({ type: "updateExtension", extensionId: "x", changes: { offset: 5.5, width: 5 } });
    expect(editor.commitPreview()).toBe(true);
    expect(notice()).toMatch(/hides a porch\. It comes back/);
  });
});
