import { describe, expect, it } from "vitest";
import { BRIEF_PRESETS } from "@/domain/brief/rooms";
import { DEFAULT_BRIEF, presetBrief, withPicks, type HouseBrief } from "@/domain/brief/schema";
import { layoutFaults } from "@/domain/agent/knockOns";
import { validateDocument } from "@/domain/commands";
import { createPlanDocument } from "@/domain/commands/factory";
import { assessHouseSense } from "@/domain/design/houseSense";
import { hardCount } from "@/domain/design/sense";
import { planLayouts } from "@/domain/design/stripPlanner";
import { analyzeEnvelope } from "@/domain/geometry/envelope";
import { furnitureIssues } from "@/domain/furniture/issues";
import { levelKeepOut } from "@/domain/geometry/stairs";
import { floorsOf } from "@/domain/plan/levels";
import type { PlanDocument } from "@/domain/plan/types";
import { newHouse } from "../helpers";

const mansion = presetBrief(BRIEF_PRESETS.find((p) => p.id === "mansion")!);
const family = withPicks(DEFAULT_BRIEF, { master_bedroom: 1, double_bedroom: 3, ensuite: 1, family_bathroom: 1, open_plan: 1, living_room: 1, wc: 1 });
const R = (...xy: number[]) => Array.from({ length: xy.length / 2 }, (_, i) => ({ x: xy[2 * i], y: xy[2 * i + 1] }));

const sized = (brief: HouseBrief, count = 1) => planLayouts({ intent: { action: "generate_layouts", brief, count, footprint: "auto" }, source: newHouse(), brief, idPrefix: "m" });
const drawn = (outline: Array<{ x: number; y: number }>, brief: HouseBrief, count = 1) => {
  const source = createPlanDocument({ id: "s", outline });
  return { source, ...planLayouts({ intent: { action: "generate_layouts", brief, count, footprint: "source" }, source, brief, idPrefix: "m", fill: true }) };
};
const cornersOf = (doc: PlanDocument) => {
  const env = analyzeEnvelope(doc.levels[0]);
  return env.ok ? env.info.edges.length : 0;
};
const roomsOf = (doc: PlanDocument) => floorsOf(doc).flatMap((l) => Object.values(l.rooms).map((r) => r.type));

/** Valid, every room reached and lit, and nothing standing in anything else. */
function sound(doc: PlanDocument, label: string) {
  expect(validateDocument(doc), label).toEqual([]);
  expect([...layoutFaults(doc).values()], label).toEqual([]);
  expect(hardCount(assessHouseSense(doc).findings), label).toBe(0);
  for (const l of floorsOf(doc)) expect([...furnitureIssues(l, levelKeepOut(doc, l.id))], `${label} ${l.name}`).toEqual([]);
}

const OUTLINES = {
  L: R(0, 0, 24, 0, 24, 12, 10, 12, 10, 24, 0, 24),
  T: R(9, 0, 19, 0, 19, 9, 28, 9, 28, 21, 0, 21, 0, 9, 9, 9),
  U: R(0, 0, 26, 0, 26, 22, 18, 22, 18, 12, 8, 12, 8, 22, 0, 22),
  Z: R(0, 0, 18, 0, 18, 8, 28, 8, 28, 20, 10, 20, 10, 12, 0, 12),
  H: R(0, 0, 9, 0, 9, 7, 20, 7, 20, 0, 29, 0, 29, 24, 20, 24, 20, 18, 9, 18, 9, 24, 0, 24),
  cross: R(9, 0, 20, 0, 20, 8, 29, 8, 29, 20, 20, 20, 20, 28, 9, 28, 9, 20, 0, 20, 0, 8, 9, 8),
  "cut corner": R(0, 0, 20, 0, 26, 6, 26, 16, 0, 16),
  butterfly: R(0, 0, 24, 0, 32, 12, 25, 18, 18, 13, 6, 13, -1, 18, -8, 12),
};

describe("mansions sized from their rooms", () => {
  // The garage built onto the side adds four corners of its own.
  for (const [shape, corners] of [["L", 10], ["T", 12], ["U", 12]] as const)
    it(`come as ${/^L/.test(shape) ? "an" : "a"} ${shape} when asked`, () => {
      const [c] = sized({ ...mansion, houseShape: shape }).candidates;
      sound(c.document, shape);
      expect(cornersOf(c.document)).toBe(corners);
      expect(c.summary).toContain(`${shape}-shaped`);
      expect(roomsOf(c.document).filter((t) => t === "bedroom")).toHaveLength(5);
      expect(c.document.basement).toBeDefined();
    });

  it("go to three floors in an L, every floor in the same shape", () => {
    const [c] = sized({ ...mansion, houseShape: "L", storeys: 3 }).candidates;
    sound(c.document, "three floors");
    expect(c.document.levels).toHaveLength(3);
  });

  it("offer several shapes when any will do", () => {
    const { candidates } = sized({ ...mansion, houseShape: "any" }, 3);
    for (const c of candidates) sound(c.document, c.variant!);
    expect(new Set(candidates.map((c) => c.summary.match(/[LTU]-shaped/)?.[0])).size).toBeGreaterThan(1);
  });
});

describe("mansions in an outline someone drew", () => {
  for (const [name, outline] of Object.entries(OUTLINES))
    it(`fill ${/^[LH]/.test(name) ? "an" : "a"} ${name}, and leave its walls where they were drawn`, () => {
      const { source, candidates } = drawn(outline, { ...mansion, storeys: 2 });
      const [c] = candidates;
      sound(c.document, name);
      expect(c.arrangement).toMatch(/^grand/);
      const [before, after] = [source, c.document].map((d) => analyzeEnvelope(d.levels[0]));
      // A car can get into the garage, or the notes say it can't.
      expect(Object.values(c.document.levels[0].openings).some((o) => o.kind === "door" && o.garage) || c.notes.join(" ").includes("no door for a car")).toBe(true);
      expect(after.ok && after.info.axisRing).toEqual(before.ok && before.info.axisRing);
    });

  it("fill three floors of an H, whose arms need more rooms than its size says", () => {
    const [c] = drawn(OUTLINES.H, { ...mansion, storeys: 3 }).candidates;
    sound(c.document, "H");
    expect(c.notes.join(" ")).toContain("as guest rooms");
  });

  it("add rooms where a small family's house is drawn huge, and say so", () => {
    const [c] = drawn(OUTLINES.U, { ...family, storeys: 2 }).candidates;
    sound(c.document, "family");
    expect(c.notes.join(" ")).toMatch(/Your outline has space to spare, so .* added\./);
    expect(roomsOf(c.document).length).toBeGreaterThan(14);
  });

  it("keep their basement in an outline too narrow for a gallery", () => {
    const [c] = drawn(R(0, 0, 20, 0, 20, 10, 9, 10, 9, 17, 0, 17), { ...mansion, storeys: 2 }).candidates;
    expect(c.document.basement).toBeDefined();
    expect(Object.values(c.document.basement!.rooms).map((r) => r.type)).toEqual(expect.arrayContaining(["pool", "gym", "cinema"]));
    expect(roomsOf({ ...c.document, basement: undefined })).not.toContain("cinema");
  });

  it("leave rooms out where there isn't space, and say which", () => {
    const [c] = drawn(R(0, 0, 22, 0, 22, 11, 10, 11, 10, 18, 0, 18), { ...mansion, basement: undefined, storeys: 1 }).candidates;
    sound(c.document, "small");
    expect(c.notes.join(" ")).toMatch(/There wasn't space for .* in this outline\./);
  });
});
