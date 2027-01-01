import { describe, expect, it } from "vitest";
import { exteriorTools } from "@/domain/agent/exteriorTools";
import { bayGarageTools } from "@/domain/agent/bayGarageTools";
import { gardenTools } from "@/domain/agent/gardenTools";
import { countRooms } from "@/domain/agent/houseRooms";
import { houseTools } from "@/domain/agent/houseTools";
import { sameOutside } from "@/domain/agent/keepOutside";
import { layoutFaults } from "@/domain/agent/knockOns";
import { bedless } from "@/domain/agent/seating";
import type { ToolOutcome } from "@/domain/agent/types";
import { BRIEF_PRESETS } from "@/domain/brief/rooms";
import { DEFAULT_BRIEF, normaliseBrief, presetBrief, type HouseBrief } from "@/domain/brief/schema";
import { validateDocument } from "@/domain/commands";
import { furnitureIssues } from "@/domain/furniture/issues";
import { levelKeepOut } from "@/domain/geometry/stairs";
import type { PlanDocument } from "@/domain/plan/types";
import { projectFromRooms } from "@/domain/project/fromRooms";
import { NEW_PROJECT_APPEARANCE } from "@/domain/project/schema";
import { addWall, apply, newHouse } from "../helpers";

const tools = [...houseTools, ...exteriorTools, ...bayGarageTools, ...gardenTools];
let calls = 0;
function call(document: PlanDocument, name: string, input: unknown): ToolOutcome {
  const tool = tools.find((t) => t.name === name)!;
  // Sized from its rooms, as every house made on Home is: the case that used to resize the house.
  return tool.run({ document, brief: DEFAULT_BRIEF, appearance: NEW_PROJECT_APPEARANCE, sizing: { footprint: "auto" }, idPrefix: `t${++calls}-` }, tool.input.parse(input));
}
function changed(outcome: ToolOutcome) {
  if (!outcome.ok || outcome.kind !== "change") throw new Error(`Not a change: ${JSON.stringify(outcome)}`);
  expect(validateDocument(outcome.document)).toEqual([]);
  return outcome;
}
function made(brief: Partial<HouseBrief> = {}): PlanDocument {
  const result = projectFromRooms(normaliseBrief({ ...DEFAULT_BRIEF, ...brief }), { id: "p", idPrefix: "p", now: "", name: "Home", count: 1 });
  if (!result.ok) throw new Error(result.message);
  return result.project.plans.find((p) => p.id === result.project.activePlanId)!.document;
}
const beds = (doc: PlanDocument) => countRooms(doc).bedrooms;
const elements = (doc: PlanDocument) => doc.levels.flatMap((l) => Object.values(l.elements ?? {}));

describe("adding rooms keeps the outside of the house", () => {
  it("puts more bedrooms inside the walls it has, with a way in, daylight and nothing blocked", () => {
    for (const brief of [{}, { bedrooms: 2 }, { bedrooms: 4 }, { houseShape: "L" as const }]) {
      const doc = made(brief);
      const out = changed(call(doc, "replan_house", { bedrooms: beds(doc) + 1 }));
      expect(beds(out.document)).toBe(beds(doc) + 1);
      expect(sameOutside(doc, out.document)).not.toBeNull();
      expect([...layoutFaults(out.document).values()].filter((fault) => ![...layoutFaults(doc).values()].includes(fault))).toEqual([]);
      for (const l of out.document.levels) expect([...furnitureIssues(l, levelKeepOut(out.document, l.id)).values()]).toEqual([]);
      expect(out.summary).toContain("The outside of the house stays as it was");
      expect(out.summary).not.toMatch(/ground floor is (bigger|smaller)/);
    }
  });

  it("leaves what was put on the outside exactly where it was", () => {
    let doc = made({ bedrooms: 3 });
    for (const [name, input] of [
      ["add_porch", {}],
      ["add_chimney", { side: "west" }],
      ["add_extension", { side: "north", widthM: 3, depthM: 3, roof: "gabled" }],
      ["set_wall_finish", { side: "south", finish: "stone" }],
    ] as const) doc = changed(call(doc, name, input)).document;
    const out = changed(call(doc, "replan_house", { rooms: { office: 1 } }));
    const place = (d: PlanDocument) => elements(d).map((e) => [e.kind, e.offset, e.width]).sort();
    expect(place(out.document)).toEqual(place(doc));
    const built = (d: PlanDocument) => Object.values(d.levels[0].extensions ?? {}).map((x) => d.levels[0].rooms[x.roomId].name);
    expect(built(out.document)).toEqual(built(doc));
    const stone = (d: PlanDocument) => Object.values(d.levels[0].walls).filter((w) => w.finish === "stone").length;
    expect(stone(out.document)).toBe(stone(doc));
    expect(out.data?.notKept ?? []).toEqual([]);
  });

  it("keeps most windows where they were, and says how many moved", () => {
    const doc = made();
    const out = changed(call(doc, "replan_house", { bedrooms: beds(doc) + 1 }));
    const windows = (d: PlanDocument) => Object.values(d.levels[0].openings).filter((o) => o.kind === "window");
    const now = new Map(windows(out.document).map((w) => [w.id, w]));
    const still = windows(doc).filter((w) => now.get(w.id)?.offset === w.offset && now.get(w.id)?.width === w.width);
    expect(still.length).toBeGreaterThan(windows(doc).length / 2);
  });

  it("changes nothing and asks when the rooms don't fit, then does it once the user agrees", () => {
    const doc = made({ bedrooms: 3, storeys: 2 });
    const refused = call(doc, "replan_house", { bedrooms: 5 });
    expect(refused).toMatchObject({ ok: false, code: "outside-would-change" });
    expect(!refused.ok && refused.message).toMatch(/it would be [\d.]+ × [\d.]+ m outside, where it's [\d.]+ × [\d.]+ m now/);
    const agreed = changed(call(doc, "replan_house", { bedrooms: 5, outsideMayChange: true }));
    expect(beds(agreed.document)).toBe(5);
    expect(sameOutside(doc, agreed.document)).toBeNull();
  });

  it("offers a bigger house rather than squeezing two more bedrooms into a bungalow", () => {
    const doc = made(presetBrief(BRIEF_PRESETS.find((p) => p.id === "family-3")!));
    const refused = call(doc, "replan_house", { bedrooms: 5 });
    expect(refused).toMatchObject({ ok: false, code: "outside-would-change" });
    const said = refused.ok ? "" : refused.message;
    expect(said).toContain("They'd only squeeze in");
    expect(said).toMatch(/too long and narrow|only [\d.]+ m/);
    expect(said).toMatch(/it would be [\d.]+ × [\d.]+ m outside/);
    // Someone who would rather have small rooms than a bigger house gets them, and is told what's poor about them.
    const tight = changed(call(doc, "replan_house", { bedrooms: 5, tightIsFine: true }));
    expect(beds(tight.document)).toBe(5);
    expect(sameOutside(doc, tight.document)).not.toBeNull();
    expect(tight.summary).toContain("Not ideal:");
    // One more fits well enough, with a bed in every bedroom.
    const one = changed(call(doc, "replan_house", { bedrooms: 4 }));
    expect(bedless(one.document)).toEqual([]);
    expect(one.summary).not.toContain("Not ideal");
  });

  it("still changes the outside when that's what was asked for", () => {
    const doc = made();
    expect(sameOutside(doc, changed(call(doc, "replan_house", { shape: "L" })).document)).toBeNull();
    expect(changed(call(doc, "replan_house", { storeys: 2 })).document.levels).toHaveLength(2);
  });

  it("answers instead of breaking when one room is all there is to plan", () => {
    const doc = addWall(newHouse(10, 10), "mid", [0.15, 5], [9.85, 5]);
    expect(call(doc, "replan_house", { bedrooms: 1, outsideMayChange: true }).ok).toBe(false);
    const named = apply(doc, { type: "updateRoom", roomId: Object.keys(doc.levels[0].rooms)[0], changes: { type: "living" } });
    expect(() => call(named, "replan_house", { bedrooms: 1 })).not.toThrow();
  });
});
