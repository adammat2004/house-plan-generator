import { describe, expect, it } from "vitest";
import { exteriorTools } from "@/domain/agent/exteriorTools";
import { gardenSummary, gardenTools } from "@/domain/agent/gardenTools";
import { createToolRegistry } from "@/domain/agent/registry";
import type { ToolOutcome } from "@/domain/agent/types";
import { DEFAULT_BRIEF } from "@/domain/brief/schema";
import { validateDocument } from "@/domain/commands";
import type { PlanDocument } from "@/domain/plan/types";
import { NEW_PROJECT_APPEARANCE } from "@/domain/project/schema";
import { apply, envelope, level, newHouse } from "../helpers";

const registry = createToolRegistry([...exteriorTools, ...gardenTools]);
let n = 0;
function call(document: PlanDocument, name: string, input: unknown): ToolOutcome {
  const tool = registry.get(name)!;
  return tool.run({ document, brief: DEFAULT_BRIEF, appearance: NEW_PROJECT_APPEARANCE, idPrefix: `t${++n}-` }, tool.input.parse(input));
}
function changed(document: PlanDocument, name: string, input: unknown) {
  const out = call(document, name, input);
  if (!out.ok || out.kind !== "change") throw new Error(`${name} failed: ${out.ok ? "not a change" : out.message}`);
  expect(validateDocument(out.document)).toEqual([]);
  return out;
}
const house = () => {
  const doc = newHouse(12, 9);
  return apply(doc, { type: "setRearWall", wallId: envelope(doc).sides.north });
};

describe("garden tools", () => {
  it("adds a patio, a garage and a driveway to it, changes them and takes them away", () => {
    const patio = changed(house(), "add_to_garden", { kind: "patio", surface: "decking", widthM: 6 });
    expect(patio.summary).toBe("Added a 6.0 × 3.5 m patio in timber decking on the north side.");
    const garage = changed(patio.document, "add_to_garden", { kind: "garage", cars: 2, roof: "hipped", finish: "brick" });
    const drive = changed(garage.document, "add_to_garden", { kind: "driveway" });
    const seen = gardenSummary(level(drive.document));
    expect(seen).toMatchObject({ automaticTerrace: false, automaticDrive: false });
    expect(seen.items!.map((i) => [i.kind, i.side])).toEqual([["patio", "north"], ["detached garage", "east"], ["driveway", "east"]].map((x) => expect.arrayContaining([x[0]])));
    const id = seen.items![1].id;
    const moved = changed(drive.document, "update_garden_item", { itemId: id, side: "west", cars: 1 });
    expect(gardenSummary(level(moved.document)).items!.find((i) => i.id === id)).toMatchObject({ side: "west", widthM: 3.4 });
    expect(call(moved.document, "update_garden_item", { itemId: id, surface: "gravel" })).toMatchObject({ ok: false });
    const bigger = changed(moved.document, "update_garden_item", { itemId: seen.items![0].id, depthM: 5 });
    expect(gardenSummary(level(bigger.document)).items![0].depthM).toBe(5);
    const gone = changed(bigger.document, "remove_garden_item", { itemId: id });
    expect(gardenSummary(level(gone.document)).items).toHaveLength(2);
  });

  it("takes away the terrace the garden comes with", () => {
    const out = changed(house(), "remove_garden_item", { kind: "patio" });
    expect(out.summary).toBe("Removed the terrace.");
    expect(gardenSummary(level(out.document)).automaticTerrace).toBe(false);
    expect(call(out.document, "remove_garden_item", { kind: "patio" })).toMatchObject({ ok: false, code: "not-found" });
  });

  it("adds a balcony upstairs with doors, restyles it, and explains when there's no upstairs", () => {
    expect(call(house(), "add_balcony", {})).toMatchObject({ ok: false, message: expect.stringMatching(/upper floor/) });
    const two = apply(house(), { type: "addLevel" });
    const added = changed(two, "add_balcony", { balustrade: "glass" });
    expect(added.summary).toBe("Added a 2.8 m balcony on the north side of the first floor, with glass doors onto it.");
    const [b] = Object.values(added.document.levels[1].elements!);
    const wider = changed(added.document, "update_exterior_element", { elementId: b.id, widthM: 4, balustrade: "timber" });
    expect(wider.document.levels[1].elements![b.id]).toMatchObject({ width: 4, balustrade: "timber" });
    expect(call(two, "add_balcony", { floor: 0 })).toMatchObject({ ok: false });
  });
});
