import { describe, expect, it } from "vitest";
import { EXTERIOR_PRESETS } from "@/domain/project/exterior";
import { NEW_PROJECT_APPEARANCE } from "@/domain/project/schema";
import { DRAFT_NAME, isUntouchedDraft, STARTING_BRIEF } from "@/home/drafts";
import { homeProject } from "@/home/startHouse";

const ids = { id: "h", idPrefix: "h", now: "2026-12-17T00:00:00Z" };

describe("houses started on Home", () => {
  it("come with their layouts made and the first one open, so the outside shows straight away", () => {
    const project = homeProject({}, STARTING_BRIEF, ids);
    const generated = project.plans.filter((p) => p.origin.kind === "generated");
    expect(generated.length).toBeGreaterThan(1);
    expect(project.activePlanId).toBe(generated[0].id);
    expect(project.name).toBe(DRAFT_NAME);
    expect(project.appearance).toEqual(NEW_PROJECT_APPEARANCE);
    // Listed on Home, unlike an untouched draft.
    expect(isUntouchedDraft(project)).toBe(false);
  });

  it("wear the look of the style card they were started from", () => {
    const project = homeProject({ preset: "traditional_brick" }, STARTING_BRIEF, ids);
    const look = EXTERIOR_PRESETS.traditional_brick.look;
    expect(project.name).toBe("Traditional brick house");
    expect(project.appearance).toMatchObject({ exterior: look.exterior, roof: look.roof, roofForm: look.roofForm, frames: look.frames, doorColour: look.doorColour });
  });
});
