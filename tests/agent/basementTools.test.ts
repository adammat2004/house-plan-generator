import { describe, expect, it } from "vitest";
import { houseTools } from "@/domain/agent/houseTools";
import { picksOfHouse } from "@/domain/agent/houseRooms";
import { planSummary } from "@/domain/agent/summary";
import { builtinTools } from "@/domain/agent/tools";
import type { ToolContext, ToolOutcome } from "@/domain/agent/types";
import { BRIEF_PRESETS } from "@/domain/brief/rooms";
import { DEFAULT_BRIEF, presetBrief, type HouseBrief } from "@/domain/brief/schema";
import { validateDocument } from "@/domain/commands";
import type { PlanDocument } from "@/domain/plan/types";
import { projectFromRooms } from "@/domain/project/fromRooms";
import { NEW_PROJECT_APPEARANCE } from "@/domain/project/schema";

let calls = 0;
function run(name: string, input: unknown, context: ToolContext): ToolOutcome {
  const tool = [...builtinTools, ...houseTools].find((t) => t.name === name)!;
  return tool.run(context, tool.input.parse(input));
}
function change(document: PlanDocument, name: string, input: unknown, brief: HouseBrief = DEFAULT_BRIEF) {
  const out: ToolOutcome = run(name, input, { document, brief, appearance: NEW_PROJECT_APPEARANCE, sizing: { footprint: "auto" }, idPrefix: `t${++calls}-` });
  if (!out.ok || out.kind !== "change") throw new Error(`Not a change: ${JSON.stringify(out)}`);
  expect(validateDocument(out.document)).toEqual([]);
  return out;
}
const house = (preset: string): { document: PlanDocument; brief: HouseBrief } => {
  const brief = presetBrief(BRIEF_PRESETS.find((p) => p.id === preset)!);
  const made = projectFromRooms(brief, { id: "p", idPrefix: "p", now: "", name: "Home", count: 1 });
  if (!made.ok) throw new Error(made.message);
  return { document: made.project.plans.find((p) => p.id === made.project.activePlanId)!.document, brief };
};
const below = (doc: PlanDocument) => Object.values(doc.basement?.rooms ?? {}).map((r) => r.type);

describe("basements in the chat", () => {
  it("add one with the rooms asked for, see it, change a room in it and take it off", () => {
    const { document, brief } = house("family-3");
    const dug = change(document, "add_basement", { rooms: ["pool", "gym"] }, brief);
    expect(below(dug.document)).toEqual(expect.arrayContaining(["pool", "gym", "hall"]));
    expect(dug.summary).toMatch(/The basement has .*Swimming Pool.*The stairs go down from/);
    expect(dug.brief).toMatchObject({ basement: true, rooms: { pool: 1, gym: 1 } });
    const floors = planSummary(dug.document, brief).floors;
    expect(floors[0]).toMatchObject({ floor: "Basement" });
    expect(floors[0]).not.toHaveProperty("outside");

    const gym = Object.values(dug.document.basement!.rooms).find((r) => r.type === "gym")!;
    const swapped = change(dug.document, "set_room_type", { roomId: gym.id, type: "cinema" });
    expect(below(swapped.document)).toContain("cinema");

    const again = run("add_basement", {}, { document: dug.document, brief, appearance: NEW_PROJECT_APPEARANCE, sizing: { footprint: "auto" }, idPrefix: "x" });
    expect(again).toMatchObject({ ok: false });

    const gone = change(dug.document, "remove_basement", {}, dug.brief);
    expect(gone.document.basement).toBeUndefined();
    expect(gone.brief?.basement).toBeUndefined();
    expect(gone.document.levels[0].rooms).toEqual(dug.document.levels[0].rooms);
  });

  it("keep the basement and its rooms when the house is laid out again", () => {
    const { document, brief } = house("family-3");
    const dug = change(document, "add_basement", { rooms: ["pool", "gym"] }, brief);
    const bigger = change(dug.document, "replan_house", { bedrooms: 5, storeys: 2, outsideMayChange: true }, dug.brief);
    expect(below(bigger.document)).toEqual(expect.arrayContaining(["pool", "gym"]));
    expect(bigger.document.levels).toHaveLength(2);
    const without = change(dug.document, "replan_house", { bedrooms: 4, basement: false, rooms: { pool: 0 }, outsideMayChange: true }, dug.brief);
    expect(without.document.basement).toBeUndefined();
    expect(picksOfHouse(without.document).picks).toMatchObject({ gym: 1 });
  });

  it("read a mansion back as the rooms it was made from, and turn a family home into one", () => {
    const { document, brief } = house("mansion");
    expect(picksOfHouse(document).picks).toMatchObject({ master_bedroom: 1, double_bedroom: 5, ensuite: 6, dressing_room: 2, wc: 1, open_plan: 1, pool: 1, gym: 1, cinema: 1 });
    expect(brief.basement).toBe(true);
    const home = house("family-4");
    const grown = change(home.document, "replan_house", { bedrooms: 7, storeys: 3, threeFloorsAskedFor: true, basement: true, rooms: { ensuite: 6, pool: 1, cinema: 1 } }, home.brief);
    expect(grown.document.levels).toHaveLength(3);
    expect(below(grown.document)).toEqual(expect.arrayContaining(["pool", "cinema"]));
    expect(picksOfHouse(grown.document).picks).toMatchObject({ ensuite: 6 });
  });
});
