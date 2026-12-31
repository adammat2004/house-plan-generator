import { describe, expect, it } from "vitest";
import { validateDocument } from "@/domain/commands";
import { analyzeEnvelope } from "@/domain/geometry/envelope";
import { EXTERIOR_PRESETS } from "@/domain/project/exterior";
import { NEW_PROJECT_APPEARANCE } from "@/domain/project/schema";
import { DRAFT_NAME, HOUSE_SIZES, isUntouchedDraft, STARTING_BRIEF } from "@/home/drafts";
import type { PhotoReading } from "@/domain/agent/photoMatch";
import { homeProject, homeProjectFromOutside, homeProjectWithoutAi, roomsWithoutAi } from "@/home/startHouse";

const ids = { id: "h", idPrefix: "h", now: "2026-12-17T00:00:00Z" };

describe("houses started on Home", () => {
  it("come with their layouts made and the first one open, so the outside shows straight away", () => {
    const { project } = homeProject({}, STARTING_BRIEF, ids);
    const generated = project.plans.filter((p) => p.origin.kind === "generated");
    expect(generated.length).toBeGreaterThan(1);
    expect(project.activePlanId).toBe(generated[0].id);
    expect(project.name).toBe(DRAFT_NAME);
    expect(project.appearance).toEqual(NEW_PROJECT_APPEARANCE);
    // Listed on Home, unlike an untouched draft.
    expect(isUntouchedDraft(project)).toBe(false);
  });

  it("still have the rooms and storeys asked for when the AI can't read the words, and say so", () => {
    const { brief, note } = roomsWithoutAi("A six-bed two-storey house with a garage", "failed");
    const { project } = homeProject({ name: "6-bed two-storey house" }, brief, ids);
    expect(project.plans.find((p) => p.id === project.activePlanId)!.document.levels).toHaveLength(2);
    expect(project.brief.bedrooms).toBe(6);
    expect(project.name).toBe("6-bed two-storey house");
    expect(note).toBe("The AI couldn't read your description this time, so I only took the basics from your words: 6 bedrooms, two storeys and a garage.");
    const plain = roomsWithoutAi("White render and slate", "not-set-up");
    expect(plain.brief).toBe(STARTING_BRIEF);
    expect(plain.note).toMatch(/isn't set up here.*usual house with 3 bedrooms/);
  });

  it("open with less in them rather than not at all when what's asked for can't be planned", () => {
    const { project, note } = homeProjectWithoutAi({}, "8 bed two storey house", "failed", ids);
    expect(project.brief.bedrooms).toBe(8);
    expect(project.plans.find((p) => p.id === project.activePlanId)!.document.levels).toHaveLength(1);
    expect(note).toMatch(/8 bedrooms and two storeys.*didn't fit on two storeys, so they're on one\.$/);
  });

  it("wear the look of the style card they were started from", () => {
    const { project } = homeProject({ preset: "traditional_brick" }, STARTING_BRIEF, ids);
    const look = EXTERIOR_PRESETS.traditional_brick.look;
    expect(project.name).toBe("Traditional brick house");
    expect(project.appearance).toMatchObject({ exterior: look.exterior, roof: look.roof, roofForm: look.roofForm, frames: look.frames, doorColour: look.doorColour });
  });

  it.each(["rectangle", "L", "T", "U"] as const)("come as a %s in every size and storeys when only the outside is chosen", (shape) => {
    const refused: string[] = [];
    for (const { id: size } of HOUSE_SIZES)
        for (const storeys of [1, 2] as const) {
          const what = `${size} ${shape} on ${storeys}`;
          try {
            const { project } = homeProjectFromOutside({ outside: { shape, size, storeys } }, ids);
            const { document } = project.plans.find((p) => p.id === project.activePlanId)!;
            const corners = Object.values(document.levels[0].walls).filter((w) => w.role === "external").length;
            const asked = shape === "rectangle" ? 4 : shape === "L" ? 6 : 8;
            if (document.levels.length !== storeys || corners !== asked) refused.push(`${what}: ${document.levels.length} storeys, ${corners} walls`);
          } catch (error) {
            refused.push(`${what}: ${(error as Error).message}`);
          }
        }
    expect(refused).toEqual([]);
  });

  const farmhouse: PhotoReading = {
    isHouse: true,
    isRoom: false,
    summary: "A white two-storey farmhouse with a red door.",
    storeys: 2,
    shape: "rectangle",
    frontage: null,
    frontDoorAt: null,
    style: "farmhouse",
    roof: { form: "gabled", finish: "zinc", pitch: 45, gables: "front" },
    walls: { finish: "weatherboard", colour: "white" },
    upperWalls: null,
    accents: [],
    frames: "black",
    frontDoor: "red",
    windows: { style: "grid", shutters: false },
    frontWindows: { ground: 2, upper: 3 },
    bays: [],
    garage: { cars: 0, side: "left" },
    porch: { size: "wide", roof: "flat" },
    chimneys: [],
    dormers: null,
    notMatched: ["a garage door"],
  };

  it("are made from a photo: its floors, and every layout wearing its outside", () => {
    const reading = farmhouse;
    const { project, photo } = homeProject({}, STARTING_BRIEF, ids, reading);
    const layouts = project.plans.filter((p) => p.origin.kind === "generated");
    expect(layouts.every((p) => p.document.levels.length === 2)).toBe(true);
    // The photo's plain box: every layout is a rectangle.
    const rectangle = (p: (typeof layouts)[number]) => {
      const env = analyzeEnvelope(p.document.levels[0]);
      return env.ok && env.info.isRectangle;
    };
    expect(layouts.every(rectangle)).toBe(true);
    expect(project.appearance).toMatchObject({ exterior: "weatherboard", wallColour: "white", roofForm: "gabled", roof: "zinc", roofPitch: 45, gableFacing: "front", doorColour: "red" });
    expect(layouts.every((p) => Object.values(p.document.levels[0].elements ?? {}).some((e) => e.kind === "porch"))).toBe(true);
    expect(photo?.matched[0]).toBe("two floors");
    expect(photo?.skipped).toEqual(["a garage door"]);
    expect(photo?.summary).toBe(reading.summary);
  });

  it("get a third floor when the photo has one, faced and windowed like the rest", () => {
    const { project, photo } = homeProject({}, STARTING_BRIEF, ids, { ...farmhouse, storeys: 3, upperWalls: { finish: "brick", colour: null } });
    const layouts = project.plans.filter((p) => p.origin.kind === "generated");
    for (const { document } of layouts) {
      expect(document.levels.length).toBe(3);
      expect(validateDocument(document)).toEqual([]);
      const top = document.levels[2];
      expect(Object.keys(top.rooms).length).toBeGreaterThan(2);
      const windows = Object.values(top.openings).filter((o) => o.kind === "window");
      expect(windows.length).toBeGreaterThan(0);
      expect(windows.every((o) => o.kind === "window" && o.style === "grid")).toBe(true);
      expect(top.envelope.wallIds.map((id) => top.walls[id]).every((w) => w.finish === "brick")).toBe(true);
    }
    expect(photo?.matched[0]).toBe("three floors");
    expect(photo?.skipped).toEqual(["a garage door"]);
  });

  it("open on a layout as wide or narrow as the photo's front, with every window it shows", () => {
    const ratio = (frontage: PhotoReading["frontage"]) => {
      const { project } = homeProject({}, STARTING_BRIEF, ids, { ...farmhouse, storeys: 1, frontage, frontWindows: { ground: 4, upper: 0 } });
      const { document } = project.plans.find((p) => p.id === project.activePlanId)!;
      expect(validateDocument(document)).toEqual([]);
      expect(project.sizing).toEqual({ footprint: "auto" });
      const env = analyzeEnvelope(document.levels[0]);
      if (!env.ok) throw new Error(env.message);
      const front = new Set(env.info.wallsFacing.south);
      expect(Object.values(document.levels[0].openings).filter((o) => o.kind === "window" && front.has(o.wallId)).length).toBe(4);
      expect(Object.values(document.levels[0].openings).filter((o) => o.kind === "door" && front.has(o.wallId)).length).toBe(1);
      return env.info.width / env.info.depth;
    };
    expect(ratio("wide")).toBeGreaterThan(1.6);
    expect(ratio("narrow")).toBeLessThan(1);
  });

  it("start in another shape when the rooms don't fit the photo's", () => {
    // Two storeys in a T don't fit the starting rooms.
    const { project, photo } = homeProject({}, STARTING_BRIEF, ids, { ...farmhouse, shape: "T" });
    expect(project.plans.find((p) => p.id === project.activePlanId)!.document.levels).toHaveLength(2);
    expect(photo?.skipped).toContain("the photo's T-shaped outline (these rooms don't fit in one)");
  });

  it("stop at three floors and say so for a taller house", () => {
    const { photo } = homeProject({}, STARTING_BRIEF, ids, { ...farmhouse, storeys: 5 });
    expect(photo?.matched[0]).toBe("three floors");
    expect(photo?.skipped[0]).toBe("the photo's house has 5 floors; houses here have at most 3");
  });
});
