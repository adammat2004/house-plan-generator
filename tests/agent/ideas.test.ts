import { beforeAll, describe, expect, it } from "vitest";
import { agentRegistry } from "@/domain/agent/allTools";
import { ideasFor, ideaWorks, inSentence, workingIdeas, type Idea, type IdeaHouse } from "@/domain/agent/ideas";
import { createToolRegistry } from "@/domain/agent/registry";
import { BRIEF_PRESETS } from "@/domain/brief/rooms";
import { DEFAULT_BRIEF, withPicks } from "@/domain/brief/schema";
import { projectFromRooms } from "@/domain/project/fromRooms";
import { NEW_PROJECT_APPEARANCE } from "@/domain/project/schema";
import { newHouse } from "../helpers";

function houseOf(presetId: string, storeys: 1 | 2): IdeaHouse {
  const brief = { ...withPicks(DEFAULT_BRIEF, BRIEF_PRESETS.find((p) => p.id === presetId)!.picks), storeys };
  const made = projectFromRooms(brief, { id: "p", idPrefix: "s", now: "2026-10-10T00:00:00Z", name: "T", count: 1 });
  if (!made.ok) throw new Error(made.message);
  return { document: made.project.plans.at(-1)!.document, brief: made.project.brief, appearance: NEW_PROJECT_APPEARANCE };
}
const working = (house: IdeaHouse, place: Parameters<typeof workingIdeas>[1], most = 16) => {
  const out: Idea[] = [];
  for (const idea of workingIdeas(house, place, agentRegistry)) if (idea && out.push(idea) >= most) break;
  return out;
};
/** The house after an idea has been done to it. */
function done(house: IdeaHouse, idea: Idea): IdeaHouse {
  const tool = agentRegistry.get(idea.try.tool)!;
  const made = tool.run({ ...house, idPrefix: "t-" }, tool.input.parse(idea.try.input));
  if (!made.ok || made.kind !== "change") throw new Error(`${idea.title} failed`);
  return { ...house, document: made.document, appearance: made.appearance ?? house.appearance, brief: made.brief ?? house.brief };
}

describe("what the assistant suggests", () => {
  let bungalow: IdeaHouse;
  let twoFloors: IdeaHouse;
  beforeAll(() => {
    bungalow = houseOf("family-4", 1);
    twoFloors = houseOf("family-4", 2);
    expect(twoFloors.document.levels).toHaveLength(2);
  });

  it("asks its tools only for things they take", () => {
    for (const house of [bungalow, twoFloors]) {
      for (const place of ["plan", "exterior", "interior"] as const) {
        for (const idea of ideasFor(house, place)) {
          const tool = agentRegistry.get(idea.try.tool);
          expect(tool, idea.title).toBeDefined();
          expect(tool!.input.safeParse(idea.try.input).success, idea.title).toBe(true);
          expect(idea.title.length, idea.title).toBeLessThanOrEqual(60);
        }
      }
    }
  });

  it("has a first page of ideas for every place, all different", () => {
    for (const house of [bungalow, twoFloors]) {
      for (const place of ["plan", "exterior", "interior", "any"] as const) {
        const ideas = working(house, place, 8);
        expect(ideas.length, place).toBeGreaterThanOrEqual(4);
        expect(new Set(ideas.map((i) => i.id)).size).toBe(ideas.length);
        expect(new Set(ideas.map((i) => i.title)).size).toBe(ideas.length);
      }
    }
  });

  it("offers a balcony only with an upstairs, and an upstairs only without one", () => {
    const ids = (house: IdeaHouse, place: "plan" | "exterior") => working(house, place).map((i) => i.id);
    expect(ids(bungalow, "exterior")).not.toContain("balcony");
    expect(ids(twoFloors, "exterior")).toContain("balcony");
    expect(ids(bungalow, "plan")).toContain("floor");
    expect(ids(twoFloors, "plan")).not.toContain("floor");
  });

  it("stops suggesting what the house now has", () => {
    for (const id of ["porch", "balcony", "garage", "garden-room", "patio", "door"]) {
      const idea = ideasFor(twoFloors, "exterior").find((i) => i.id === id && ideaWorks(i, twoFloors, agentRegistry));
      expect(idea, id).toBeDefined();
      expect(ideasFor(done(twoFloors, idea!), "exterior").map((i) => i.id)).not.toContain(id);
    }
  });

  it("starts with what's picked", () => {
    const kitchen = Object.values(twoFloors.document.levels[0].rooms).find((r) => r.type === "kitchen_dining")!;
    const [first] = working({ ...twoFloors, focus: { kind: "room", id: kitchen.id, label: kitchen.name } }, "interior", 1);
    expect(first).toMatchObject({ picked: true, try: { input: { roomId: kitchen.id } } });
    const [wall] = working({ ...twoFloors, focus: { kind: "wall", id: "w", label: "Back wall", side: "north" } }, "exterior", 1);
    expect(wall.picked).toBe(true);
    expect(wall.ask).toContain("the back");
  });

  it("never suggests what a missing tool would do, or what wouldn't work", () => {
    const porch = ideasFor(bungalow, "exterior").find((i) => i.id === "porch")!;
    expect(ideaWorks(porch, bungalow, agentRegistry)).toBe(true);
    expect(ideaWorks(porch, bungalow, createToolRegistry([]))).toBe(false);
    // An empty shell has no front door to shelter.
    expect(ideaWorks(porch, { ...bungalow, document: newHouse() }, agentRegistry)).toBe(false);
  });

  it("copes with an empty shell", () => {
    const shell = { ...bungalow, document: newHouse() };
    for (const place of ["plan", "exterior", "interior"] as const) expect(() => working(shell, place)).not.toThrow();
  });

  it("talks about rooms the way people do", () => {
    expect(inSentence("Kitchen / Living / Dining")).toBe("the open-plan kitchen");
    expect(inSentence("Kitchen / Dining")).toBe("the kitchen-diner");
    expect(inSentence("Master Bedroom")).toBe("the master bedroom");
    expect(inSentence("Bedroom 2")).toBe("bedroom 2");
    expect(inSentence("WC")).toBe("the WC");
    expect(inSentence("Ava's Room")).toBe("Ava's Room");
  });
});
