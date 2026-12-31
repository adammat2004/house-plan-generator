import { describe, expect, it } from "vitest";
import { withPicks, DEFAULT_BRIEF } from "@/domain/brief/schema";
import { applyCommand } from "@/domain/commands";
import { validateDocument } from "@/domain/commands/validate";
import { analyzeEnvelope } from "@/domain/geometry/envelope";
import { STARTING_SHAPES } from "@/domain/geometry/outlineDrawing";
import { roomRegion } from "@/domain/design/analysis";
import { deriveLevelGeometry } from "@/domain/geometry/derive";
import { layoutsInside, outlineFromText, outlineToText, projectFromOutline, roomsForArea, shellOf } from "@/domain/project/fromOutline";
import { loadProjectDocument } from "@/domain/project/schema";

const shape = (id: string) => STARTING_SHAPES.find((s) => s.id === id)!.outline;
const brief = (area: number, storeys: 1 | 2 = 1) => ({ ...withPicks(DEFAULT_BRIEF, roomsForArea(area)), storeys });

describe("filling a drawn house with rooms", () => {
  for (const { id, outline } of STARTING_SHAPES) {
    it(`lays rooms out in the ${id}, all of it and nothing past it`, () => {
      const shell = shellOf({ outline, garden: "north" }, { id: "drawn" });
      if (!shell.ok) throw new Error(shell.message);
      const env = analyzeEnvelope(shell.plan.levels[0]);
      if (!env.ok) throw new Error(env.message);
      const [first] = layoutsInside(shell.plan, brief(env.info.grossArea), { count: 1, idPrefix: "f" }).candidates;
      expect(first).toBeDefined();
      expect(validateDocument(first.document)).toEqual([]);
      const [level] = first.document.levels;
      const after = analyzeEnvelope(level);
      expect(after.ok && after.info.outsideRing).toEqual(env.info.outsideRing);
      // Every enclosed space is a room somebody can get into.
      expect(Object.keys(level.rooms)).toHaveLength(deriveLevelGeometry(level).faces.length);
      expect(Object.values(level.rooms).filter((r) => /bedroom/.test(r.type)).length).toBeGreaterThanOrEqual(2);
      expect(Object.values(level.openings).some((o) => o.kind === "door" && level.walls[o.wallId].role === "external")).toBe(true);
    });
  }

  it("makes a project with the outline as drawn, layouts to choose from and the first open", () => {
    const made = projectFromOutline({ outline: shape("angled"), garden: "north" }, brief(330, 2), { id: "p", idPrefix: "p", now: "2026-12-31T00:00:00.000Z", name: "Mine", count: 2 });
    if (!made.ok) throw new Error(made.message);
    const { project } = made;
    expect(project.plans.length).toBeGreaterThan(1);
    expect(project.activePlanId).toBe(project.plans[1].id);
    expect(project.plans[1].document.levels).toHaveLength(2);
    expect(loadProjectDocument(JSON.parse(JSON.stringify(project)), "2026-12-31T00:00:00.000Z").ok).toBe(true);
  });

  it("puts the garden on the side asked for, along the wall that faces it best", () => {
    const shell = shellOf({ outline: shape("angled"), garden: "north" }, { id: "drawn" });
    if (!shell.ok) throw new Error(shell.message);
    const [level] = shell.plan.levels;
    const wall = level.walls[level.rearWallId!];
    expect(level.vertices[wall.startVertexId].y).toBe(level.vertices[wall.endVertexId].y);
  });

  it("makes the biggest bedroom the master when no ensuite holds it in place", () => {
    const shell = shellOf({ outline: outlineFromText("0,0_13,0_16,8_9,13_0,11")!, garden: "north" }, { id: "drawn" });
    if (!shell.ok) throw new Error(shell.message);
    const { candidates } = layoutsInside(shell.plan, brief(170), { count: 4, idPrefix: "f" });
    expect(candidates.length).toBeGreaterThan(0);
    for (const { document } of candidates) {
      const [level] = document.levels;
      const rooms = Object.values(level.rooms);
      if (rooms.some((r) => r.name === "Ensuite")) continue;
      const size = (type: string) => Math.max(0, ...rooms.filter((r) => r.type === type).map((r) => roomRegion(level, r.id)!.clearArea));
      expect(size("primary_bedroom") * 1.1).toBeGreaterThanOrEqual(size("bedroom"));
    }
  });

  it("says why an outline can't be a house", () => {
    expect(shellOf({ outline: [{ x: 0, y: 0 }, { x: 10, y: 8 }, { x: 10, y: 0 }, { x: 0, y: 8 }], garden: "north" }, { id: "x" })).toMatchObject({ ok: false });
  });

  it("reads outlines from links, and nothing else", () => {
    expect(outlineFromText(outlineToText(shape("L")))).toEqual(shape("L"));
    for (const bad of [null, "", "1,2_3,4", "a,b_c,d_e,f", "0,0_1,1_2,2,2"]) expect(outlineFromText(bad)).toBeNull();
  });

  it("asks for more rooms the bigger the house is", () => {
    const counts = [40, 90, 140, 200, 320, 480, 700].map((a) => Object.values(roomsForArea(a)).reduce((s, n) => s + n, 0));
    expect(counts).toEqual([...counts].sort((a, b) => a - b));
  });
});

describe("pushing and pulling walls at an angle", () => {
  const furnished = () => {
    const shell = shellOf({ outline: shape("angled"), garden: "north" }, { id: "drawn" });
    if (!shell.ok) throw new Error(shell.message);
    return layoutsInside(shell.plan, brief(165), { count: 1, idPrefix: "f" }).candidates[0].document;
  };
  it("moves one out square to itself, with its neighbours and inside walls reaching it", () => {
    const doc = furnished();
    const [level] = doc.levels;
    const before = analyzeEnvelope(level);
    if (!before.ok) throw new Error(before.message);
    // The angled wing's end wall, 7.3 m, pushed out half a metre.
    const index = before.info.edges.findIndex((e) => Math.abs(e.axis.length - 7.3) < 0.1);
    const moved = applyCommand(doc, { type: "moveOutlineEdge", openingsGiveWay: true, wallId: level.envelope.wallIds[index], outward: 0.5 });
    if (!moved.ok) throw new Error(moved.issues[0].message);
    const after = analyzeEnvelope(moved.document.levels[0]);
    if (!after.ok) throw new Error(after.message);
    expect(after.info.grossArea).toBeGreaterThan(before.info.grossArea + 3);
    expect(after.info.edges.map((e) => e.facing)).toEqual(before.info.edges.map((e) => e.facing));
    expect(Object.keys(moved.document.levels[0].rooms)).toHaveLength(Object.keys(level.rooms).length);
    expect(validateDocument(moved.document)).toEqual([]);
  });
  it("lets go of an inside wall that ended on a corner it moves", () => {
    const doc = furnished();
    const [level] = doc.levels;
    const index = level.envelope.wallIds.findIndex((_, i) => {
      const env = analyzeEnvelope(level);
      return env.ok && Math.abs(env.info.edges[i].axis.length - 9.9) < 0.1;
    });
    expect(applyCommand(doc, { type: "moveOutlineEdge", openingsGiveWay: true, wallId: level.envelope.wallIds[index], outward: -0.2 })).toMatchObject({ ok: true });
  });
  it("won't make a bay in one", () => {
    const doc = furnished();
    const [level] = doc.levels;
    const env = analyzeEnvelope(level);
    if (!env.ok) throw new Error(env.message);
    const index = env.info.edges.findIndex((e) => Math.abs(e.axis.start.x - e.axis.end.x) > 1 && Math.abs(e.axis.start.y - e.axis.end.y) > 1);
    expect(applyCommand(doc, { type: "moveOutlineEdge", wallId: level.envelope.wallIds[index], outward: 0.5, from: 1, to: 3 })).toMatchObject({ ok: false });
  });
});
