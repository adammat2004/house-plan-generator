import { describe, expect, it } from "vitest";
import { analyzeEnvelope } from "@/domain/geometry/envelope";
import { EXTERIOR_PRESETS } from "@/domain/project/exterior";
import { NEW_PROJECT_APPEARANCE } from "@/domain/project/schema";
import { DRAFT_NAME, isUntouchedDraft, STARTING_BRIEF } from "@/home/drafts";
import type { PhotoReading } from "@/domain/agent/photoMatch";
import { homeProject } from "@/home/startHouse";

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

  it("wear the look of the style card they were started from", () => {
    const { project } = homeProject({ preset: "traditional_brick" }, STARTING_BRIEF, ids);
    const look = EXTERIOR_PRESETS.traditional_brick.look;
    expect(project.name).toBe("Traditional brick house");
    expect(project.appearance).toMatchObject({ exterior: look.exterior, roof: look.roof, roofForm: look.roofForm, frames: look.frames, doorColour: look.doorColour });
  });

  it("are made from a photo: its floors, and every layout wearing its outside", () => {
    const reading: PhotoReading = {
      isHouse: true,
      summary: "A white two-storey farmhouse with a red door.",
      storeys: 2,
      shape: "rectangle",
      style: "farmhouse",
      roof: { form: "gabled", finish: "zinc", pitch: 45, gables: "front" },
      walls: { finish: "weatherboard", colour: "white" },
      upperWalls: null,
      accents: [],
      frames: "black",
      frontDoor: "red",
      windows: { style: "grid", shutters: false },
      porch: { size: "wide", roof: "flat" },
      chimneys: [],
      dormers: null,
      notMatched: ["a garage door"],
    };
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
});
