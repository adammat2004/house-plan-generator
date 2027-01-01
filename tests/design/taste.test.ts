import { describe, expect, it } from "vitest";
import { agentRegistry } from "@/domain/agent/allTools";
import { ideasFor, ideaWorks, type IdeaHouse } from "@/domain/agent/ideas";
import { planSummary } from "@/domain/agent/summary";
import { roomsIdeas } from "@/domain/brief/ideas";
import { BRIEF_PRESETS } from "@/domain/brief/rooms";
import { DEFAULT_BRIEF, withPicks } from "@/domain/brief/schema";
import { picksWithSpace, roomsWithSpace, STYLE_LOOKS, tasteOf, withSpace } from "@/domain/design/taste";
import { EXTERIOR_PRESET_IDS } from "@/domain/project/exterior";
import { projectFromRooms } from "@/domain/project/fromRooms";
import { INTERIOR_STYLES, NEW_PROJECT_APPEARANCE } from "@/domain/project/schema";

const family = withPicks(DEFAULT_BRIEF, BRIEF_PRESETS.find((p) => p.id === "family-3")!.picks);
function house(): IdeaHouse {
  const made = projectFromRooms(family, { id: "p", idPrefix: "s", now: "2026-10-10T00:00:00Z", name: "T", count: 1 });
  if (!made.ok) throw new Error(made.message);
  return { document: made.project.plans.at(-1)!.document, brief: made.project.brief, appearance: NEW_PROJECT_APPEARANCE };
}

describe("what a person says they like", () => {
  it("is read back from the brief and the look, and a change of mind replaces it", () => {
    expect(tasteOf(DEFAULT_BRIEF, NEW_PROJECT_APPEARANCE)).toEqual({});
    const open = withSpace(DEFAULT_BRIEF, "open");
    expect(tasteOf(open, { interiorStyle: "coastal" })).toEqual({ style: "coastal", space: "open" });
    expect(tasteOf(withSpace(open, "separate"), undefined)).toEqual({ space: "separate" });
  });

  it("changes the list of rooms before there's a plan, there and back", () => {
    const open = roomsWithSpace(family, family.rooms!, "open");
    expect(open.rooms).toMatchObject({ open_plan: 1 });
    expect(open.rooms!.kitchen_dining).toBeUndefined();
    const apart = picksWithSpace(open.rooms!, "separate");
    expect(apart).toMatchObject({ kitchen_dining: 1, living_room: 1 });
    expect(apart.open_plan).toBeUndefined();
    expect(picksWithSpace(family.rooms!, "separate")).toEqual(family.rooms);
  });

  it("stops open-plan ideas for someone who likes separate rooms", () => {
    const ids = (brief: typeof family) => roomsIdeas(brief, brief.rooms!).map((i) => i.id);
    expect(ids(family)).toContain("open");
    expect(ids(roomsWithSpace(family, family.rooms!, "separate"))).not.toContain("open");
    const h = house();
    const opens = (brief: typeof family) => ideasFor({ ...h, brief }, "plan").some((i) => i.try.tool === "merge_rooms");
    expect(opens(withSpace(h.brief, "open"))).toBe(true);
    expect(opens(withSpace(h.brief, "separate"))).toBe(false);
  });

  it("has a look for every interior style, that the tools can do", () => {
    const h = house();
    for (const style of INTERIOR_STYLES) {
      const look = STYLE_LOOKS[style];
      expect(look, style).toBeDefined();
      expect(EXTERIOR_PRESET_IDS).toContain(look!.outside);
      const mine = { ...h, appearance: { ...h.appearance, interiorStyle: style } };
      const suited = ideasFor(mine, "interior").filter((i) => i.why.startsWith("Suits the"));
      expect(suited.length, style).toBeGreaterThanOrEqual(4);
      for (const idea of suited) expect(ideaWorks(idea, mine, agentRegistry), `${style}: ${idea.title}`).toBe(true);
    }
  });

  it("is told to the assistant, which can record it too", () => {
    const h = house();
    expect(planSummary(h.document, h.brief, null, undefined, h.appearance)).not.toHaveProperty("theyLike");
    const tool = agentRegistry.get("set_style_preferences")!;
    const out = tool.run({ ...h, idPrefix: "t-" }, tool.input.parse({ interiorStyle: "industrial", livingSpaces: "open" }));
    if (!out.ok || out.kind !== "change") throw new Error("failed");
    expect(out.document).toBe(h.document);
    // The furniture changes all over the house, so the answer can't be that nothing did.
    expect(out.summary).toContain("The furniture now has industrial designs and colours");
    expect(planSummary(out.document, out.brief!, null, undefined, out.appearance).theyLike).toEqual({ interiorStyle: "industrial", livingSpaces: "open" });
    expect(tool.run({ ...h, idPrefix: "t-" }, {})).toMatchObject({ ok: false });
  });
});
