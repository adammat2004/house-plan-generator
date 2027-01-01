import { describe, expect, it } from "vitest";
import { briefFromWords } from "@/domain/brief/fromWords";
import { BRIEF_PRESETS, type RoomPicks } from "@/domain/brief/rooms";
import { DEFAULT_BRIEF, normaliseBrief, presetBrief, withPicks, type HouseBrief } from "@/domain/brief/schema";
import { validateDocument } from "@/domain/commands";
import { addFilledBasement } from "@/domain/design/basement";
import { layoutFaults } from "@/domain/agent/knockOns";
import { planLayouts } from "@/domain/design/stripPlanner";
import { applyCommands, furnishInStyleCommands } from "@/domain/interior/furnishInStyle";
import { furnitureIssues } from "@/domain/furniture/issues";
import { levelKeepOut } from "@/domain/geometry/stairs";
import { floorsOf } from "@/domain/plan/levels";
import type { PlanDocument } from "@/domain/plan/types";
import { newHouse } from "../helpers";

const mansion = presetBrief(BRIEF_PRESETS.find((p) => p.id === "mansion")!);
const plan = (brief: HouseBrief, count = 1, extra: { plot?: { maxWidth?: number; maxDepth?: number } } = {}) => planLayouts({ intent: { action: "generate_layouts", brief, count, footprint: "auto", ...extra }, source: newHouse(), brief, idPrefix: "m" });
const typesOf = (doc: PlanDocument) => floorsOf(doc).flatMap((l) => Object.values(l.rooms)).reduce<Record<string, number>>((n, r) => ({ ...n, [r.type]: (n[r.type] ?? 0) + 1 }), {});

/** Valid, every room reached and lit, and nothing standing in anything else. */
function sound(doc: PlanDocument, label: string) {
  expect(validateDocument(doc), label).toEqual([]);
  expect([...layoutFaults(doc).values()], label).toEqual([]);
  for (const l of floorsOf(doc)) expect([...furnitureIssues(l, levelKeepOut(doc, l.id))], `${label} ${l.name}`).toEqual([]);
}

describe("mansions", () => {
  it("come with every room of the preset, and the leisure rooms in the basement", () => {
    const { candidates } = plan(mansion, 3);
    expect(candidates).toHaveLength(3);
    for (const c of candidates) {
      sound(c.document, c.variant!);
      expect(c.document.levels).toHaveLength(2);
      expect(typesOf(c.document)).toMatchObject({ primary_bedroom: 1, bedroom: 5, ensuite: 6, dressing: 2, kitchen_dining: 1, living: 1, dining: 1, library: 1, office: 1, utility: 1, pantry: 1, garage: 1 });
      const below = Object.values(c.document.basement!.rooms).map((r) => r.type);
      expect(below).toEqual(expect.arrayContaining(["pool", "gym", "spa", "cinema", "wine_cellar"]));
    }
    expect(new Set(candidates.map((c) => `${c.footprint!.width}x${c.footprint!.depth}`)).size).toBe(3);
  });

  it("go to three floors with one flight of stairs over another", () => {
    const [c] = plan({ ...mansion, storeys: 3 }).candidates;
    sound(c.document, "three floors");
    expect(c.document.levels).toHaveLength(3);
    expect(Object.keys(c.document.staircases ?? {})).toHaveLength(1);
  });

  it("lay out seven to twelve bedrooms over two floors", () => {
    for (const bedrooms of [7, 8, 10, 12]) {
      const picks: RoomPicks = { master_bedroom: 1, double_bedroom: bedrooms - 1, ensuite: 2, family_bathroom: 2, open_plan: 1, living_room: 1, utility: 1, office: 1 };
      const [c] = plan({ ...withPicks(DEFAULT_BRIEF, picks), storeys: 2 }).candidates;
      expect(c, `${bedrooms} bedrooms`).toBeDefined();
      sound(c.document, `${bedrooms} bedrooms`);
      const n = typesOf(c.document);
      expect(n.bedroom + n.primary_bedroom).toBe(bedrooms);
    }
  });

  it("put a pool on the ground floor when there's no basement for it", () => {
    const [c] = plan({ ...withPicks(DEFAULT_BRIEF, { master_bedroom: 1, double_bedroom: 3, ensuite: 4, open_plan: 1, pool: 1, gym: 1, wc: 1 }), storeys: 2 }).candidates;
    sound(c.document, "pool");
    expect(Object.values(c.document.levels[0].rooms).some((r) => r.type === "pool")).toBe(true);
    expect(c.document.basement).toBeUndefined();
  });

  it("keep to the plot, and grow or shrink to the size asked for", () => {
    const [small] = plan({ ...mansion, basement: undefined, storeys: 2 }, 1, { plot: { maxWidth: 24, maxDepth: 16 } }).candidates;
    expect(small.footprint!.width).toBeLessThanOrEqual(24);
    expect(small.footprint!.depth).toBeLessThanOrEqual(16);
    const area = (targetArea: number) => {
      const f = plan({ ...withPicks(DEFAULT_BRIEF, { master_bedroom: 1, double_bedroom: 5, ensuite: 6, open_plan: 1, living_room: 1, wc: 1 }), storeys: 2, targetArea }).candidates[0].footprint!;
      return f.width * f.depth * 2;
    };
    expect(area(600)).toBeGreaterThan(area(400) + 100);
  });

  it("are furnished in a style from the basement up", () => {
    const [{ document }] = plan(mansion).candidates;
    for (const style of ["traditional", "mid_century", "cosy"] as const) {
      const made = furnishInStyleCommands(document, { style, idPrefix: "s" })!;
      const dressed = applyCommands(document, made.commands)!;
      sound(dressed, style);
      const below = Object.values(dressed.basement!.furniture).map((f) => f.kind);
      expect(below, style).toEqual(expect.arrayContaining(["swimming_pool", "cinema_seats", "treadmill"]));
      expect(floorsOf(dressed).flatMap((l) => Object.values(l.rooms)).filter((r) => r.type !== "hall" && !r.interiorStyle && r.type !== "other" && r.type !== "storage"), style).toEqual([]);
    }
  });

  it("plan the same house the same way every time", () => {
    expect(plan(mansion).candidates[0].document).toEqual(plan(mansion).candidates[0].document);
  });
});

describe("a basement under an ordinary house", () => {
  it("fits under every everyday preset, on one floor or two", () => {
    for (const p of BRIEF_PRESETS.filter((x) => !x.storeys)) {
      for (const storeys of [1, 2] as const) {
        const [house] = plan({ ...presetBrief(p), storeys }).candidates;
        if (!house) continue;
        const label = `${p.id} on ${storeys}`;
        const added = addFilledBasement(house.document, "b", { rooms: ["pool", "gym"] });
        if (!added.ok) throw new Error(label);
        expect(added.missing, label).toEqual([]);
        expect(added.filled, label).toBe(true);
        sound(added.document, label);
        // The rooms above stay.
        const names = (doc: PlanDocument) => Object.values(doc.levels[0].rooms).filter((r) => !["storage", "utility"].includes(r.type)).map((r) => r.name).sort();
        expect(names(added.document), label).toEqual(names(house.document));
      }
    }
  });
});

describe("mansions in words", () => {
  it("understand a mansion, its basement and what goes in it", () => {
    const { brief, understood } = briefFromWords("A modern mansion with an indoor pool, a gym and a cinema in the basement")!;
    expect(brief).toMatchObject({ bedrooms: 6, storeys: 2, basement: true, rooms: { ensuite: 6, pool: 1, gym: 1, cinema: 1, open_plan: 1 } });
    expect(understood).toEqual(expect.arrayContaining(["a mansion", "a basement", "an indoor pool", "a gym", "a cinema"]));
    expect(normaliseBrief(brief)).toEqual(brief);
  });

  it("don't take a pool in the garden or a pool table for an indoor pool", () => {
    expect(briefFromWords("4 bedrooms with a pool in the garden")!.brief.rooms).not.toHaveProperty("pool");
    expect(briefFromWords("4 bedrooms and a pool table")!.brief.rooms).toMatchObject({ games_room: 1 });
    expect(briefFromWords("4 bedrooms and a pool table")!.brief.rooms).not.toHaveProperty("pool");
  });

  it("give every bedroom an ensuite when asked", () => {
    expect(briefFromWords("a 5 bed three storey house, every bedroom with an ensuite")!.brief).toMatchObject({ storeys: 3, bedrooms: 5, rooms: { ensuite: 5, wc: 1 } });
  });
});
