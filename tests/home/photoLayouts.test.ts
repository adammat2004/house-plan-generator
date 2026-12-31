import { describe, expect, it } from "vitest";
import type { PhotoReading } from "@/domain/agent/photoMatch";
import { validateDocument } from "@/domain/commands";
import { analyzeEnvelope } from "@/domain/geometry/envelope";
import { quarterTurn } from "@/domain/geometry/quarterTurn";
import { projectFromRooms } from "@/domain/project/fromRooms";
import { buildHouseModel } from "@/editor/rendering/three/houseModel";
import { STARTING_BRIEF } from "@/home/drafts";
import { frontDoorPlace, photoLayouts } from "@/home/photoLayouts";

const options = { id: "h", idPrefix: "h", now: "2026-12-22T00:00:00Z", name: "House", count: 5 };
const brief = { ...STARTING_BRIEF, houseShape: "rectangle" as const, storeys: 2 as const };
const reading = (frontage: PhotoReading["frontage"], frontDoorAt: PhotoReading["frontDoorAt"]) => ({ frontage, frontDoorAt }) as PhotoReading;

it("shuts the front door in the view of the whole house, and leaves it ajar in the cutaway", () => {
  const made = photoLayouts(brief, options, reading("wide", "centre"));
  if (!made.ok) throw new Error(made.message);
  const level = made.project.plans.find((p) => p.id === made.project.activePlanId)!.document.levels[0];
  const env = analyzeEnvelope(level);
  if (!env.ok) throw new Error(env.message);
  const slant = (cutaway: boolean) => {
    const doors = buildHouseModel(level, { cutaway, roof: !cutaway, dimensions: false, landscape: false, furniture: false }).boxes.filter((b) => b.kind === "door" && env.info.wallsFacing.south.includes(b.wallId!));
    expect(doors).toHaveLength(1);
    return Math.abs(Math.sin(doors[0].angle));
  };
  expect(slant(false)).toBeCloseTo(0, 6);
  expect(slant(true)).toBeCloseTo(0.5, 6);
});

describe("layouts for a photo's front", () => {
  it("turns a house with everything in it, and back again", () => {
    const made = projectFromRooms(brief, options);
    if (!made.ok) throw new Error(made.message);
    for (const { document } of made.project.plans.slice(1)) {
      const turned = quarterTurn(document, 1);
      expect(validateDocument(turned)).toEqual([]);
      const [a, b] = [analyzeEnvelope(document.levels[0]), analyzeEnvelope(turned.levels[0])];
      if (!a.ok || !b.ok) throw new Error("no outline");
      expect(b.info.width).toBeCloseTo(a.info.depth, 6);
      expect(quarterTurn(turned, -1).levels.map((l) => l.vertices)).toEqual(document.levels.map((l) => l.vertices));
    }
  });

  it.each([1, 2] as const)("gives a wide %i-storey house a wide front with the door near the middle", (storeys) => {
    const made = photoLayouts({ ...brief, storeys }, options, reading("wide", "centre"));
    if (!made.ok) throw new Error(made.message);
    const layouts = made.project.plans.filter((p) => p.origin.kind === "generated");
    expect(new Set(made.project.plans.map((p) => p.id)).size).toBe(made.project.plans.length);
    expect(layouts.every((p) => validateDocument(p.document).length === 0 && p.document.id === p.id)).toBe(true);
    const env = analyzeEnvelope(layouts[0].document.levels[0]);
    if (!env.ok) throw new Error(env.message);
    expect(made.project.activePlanId).toBe(layouts[0].id);
    expect(env.info.width / env.info.depth).toBeGreaterThan(1.5);
    expect(Math.abs(frontDoorPlace(layouts[0].document.levels[0])! - 0.5)).toBeLessThan(0.25);
  });
});

it("centres the door on a plain front when the wings read off a photo can't have one there", () => {
  const made = photoLayouts({ ...brief, houseShape: "U" }, options, reading("wide", "centre"));
  if (!made.ok) throw new Error(made.message);
  const active = made.project.plans.find((p) => p.id === made.project.activePlanId)!;
  expect(Math.abs(frontDoorPlace(active.document.levels[0])! - 0.5)).toBeLessThan(0.25);
});

it("keeps the wing of a one-storey house, however wide its front was read", () => {
  const made = photoLayouts({ ...brief, storeys: 1, houseShape: "L" }, options, reading("wide", "centre"));
  if (!made.ok) throw new Error(made.message);
  const active = made.project.plans.find((p) => p.id === made.project.activePlanId)!;
  expect(active.document.levels[0].envelope.wallIds.length).toBeGreaterThan(4);
});
