import { describe, expect, it } from "vitest";
import { bayGarageTools } from "@/domain/agent/bayGarageTools";
import { bayFit } from "@/domain/agent/bays";
import { addGarageOn } from "@/domain/agent/garage";
import { windowRooms } from "@/domain/agent/windowRooms";
import { hasFrontDoor } from "@/domain/agent/frontDoor";
import type { ToolOutcome } from "@/domain/agent/types";
import { validateDocument } from "@/domain/commands";
import { exteriorFacts } from "@/domain/design/exteriorFacts";
import type { PlanDocument, Window } from "@/domain/plan/types";
import { projectFromRooms } from "@/domain/project/fromRooms";
import { NEW_PROJECT_APPEARANCE } from "@/domain/project/schema";
import { buildElevations } from "@/editor/rendering/drawing/elevations";
import { buildGarden } from "@/editor/rendering/scene/garden";
import { buildPlanScene } from "@/editor/rendering/scene/planScene";
import { buildBuildingModel } from "@/editor/rendering/three/buildingModel";
import { STARTING_BRIEF } from "@/home/drafts";
import { apply, envelope, level, newHouse } from "../helpers";

const OPTIONS = { cutaway: false, roof: true, dimensions: false, landscape: true, furniture: false, roofForm: "hipped" as const };

/** A plain 12 × 9 m box with three windows and a door across its street side. */
function house(): PlanDocument {
  let doc = newHouse(12, 9);
  const south = envelope(doc).sides.south;
  for (const [i, offset] of [1.5, 7.2, 9.6].entries()) doc = apply(doc, { type: "addOpening", opening: { id: `w${i}`, wallId: south, kind: "window", offset, width: 1.1, height: 1.2, sillHeight: 0.9 } });
  return apply(doc, { type: "addOpening", opening: { id: "d", wallId: south, kind: "door", offset: 5, width: 0.9, height: 2.1, hinge: "start", swingSide: "left" } });
}

describe("bay windows", () => {
  it("makes a bay of the window nearest the place, clear of what's beside it", () => {
    const doc = house();
    const fit = bayFit(level(doc), "south", "left", new Set())!;
    expect(fit.windowId).toBe("w0");
    const made = apply(doc, fit.command);
    const w = level(made).openings.w0 as Window;
    expect(w).toMatchObject({ bay: true, sillHeight: 0.5 });
    expect(w.width).toBeGreaterThanOrEqual(1.2);
    expect(w.offset + w.width).toBeLessThan(5);
    expect(w.sillHeight + w.height).toBeCloseTo(2.1, 6);
    expect(bayFit(level(doc), "north", "left", new Set())).toBeNull();
  });

  it("stands out from the wall in 3D, on the plan and in the elevations", () => {
    const doc = apply(house(), bayFit(level(house()), "south", "left", new Set())!.command);
    const model = buildBuildingModel(doc, OPTIONS);
    const glass = model.boxes.find((b) => b.kind === "glass" && b.openingId === "w0")!;
    expect(glass.taper).toBeGreaterThan(0.2);
    expect(glass.center.y).toBeLessThan(-0.2);
    const sill = buildPlanScene(level(doc)).openings.find((o) => o.id === "w0")!.sill!;
    expect(Math.min(...sill.map((p) => p.y))).toBeLessThan(-0.55);
    const front = buildElevations(doc, "hipped").find((e) => e.title === "Front elevation")!;
    expect(front.elements.filter((e) => e.element === "bay").length).toBeGreaterThan(3);
    expect(exteriorFacts({ levels: doc.levels }, NEW_PROJECT_APPEARANCE)!.features).toEqual([{ kind: "bay", where: "front", floor: "ground" }]);
    // Turned back into a window in the wall.
    expect(level(apply(doc, { type: "updateOpening", openingId: "w0", changes: { bay: null } })).openings.w0).not.toHaveProperty("bay");
  });
});

describe("the assistant's tools", () => {
  const run = (name: string, document: PlanDocument, input: unknown) => bayGarageTools.find((t) => t.name === name)!.run({ document, idPrefix: "t-", appearance: NEW_PROJECT_APPEARANCE } as never, input as never) as Extract<ToolOutcome, { ok: true; kind: "change" }>;

  it("add a bay window and a garage, and the photo prompt names both", () => {
    const bay = run("add_bay_window", house(), { at: "right" });
    const made = run("add_garage", bay.document, { side: "left" });
    expect(made.summary).toBe("Added a single garage on the left.");
    const facts = exteriorFacts({ levels: made.document.levels }, NEW_PROJECT_APPEARANCE)!;
    expect(facts.features.map((f) => `${f.kind} ${f.where}`).sort()).toEqual(["bay front", "garage front"]);
  });

  it("say why when nothing fits", () => {
    expect(run("add_bay_window", newHouse(12, 9), { at: "left" })).toMatchObject({ ok: false, code: "no-space" });
    expect(run("add_garage", newHouse(4, 4), { side: "left" })).toMatchObject({ ok: false, code: "no-space" });
  });
});

describe("garages", () => {
  it.each(["left", "right"] as const)("stands on the %s with its door and a drive to the street, and is never the front door", (side) => {
    const doc = house();
    const made = addGarageOn(doc, "g-", side, 2, "hipped");
    if (!made.ok) throw new Error(made.message);
    expect(validateDocument(made.document)).toEqual([]);
    const l = level(made.document);
    expect(l.rooms[made.roomId]).toMatchObject({ type: "garage", name: "Garage" });
    const door = Object.values(l.openings).find((o) => o.kind === "door" && o.garage)!;
    expect(envelope(made.document).sideOfWall[door.wallId]).toBe("south");
    expect(door.width).toBe(4.8);
    const xs = Object.values(level(doc).vertices).map((v) => v.x);
    const inGarage = l.rooms[made.roomId].seed.x;
    expect(side === "left" ? inGarage < Math.min(...xs) : inGarage > Math.max(...xs)).toBe(true);
    // Two ways in from the street: the path and the drive.
    expect(buildGarden(l)!.path.length).toBe(buildGarden(level(doc))!.path.length + 1);
    expect(hasFrontDoor(l)).toBe(true);
    expect(hasFrontDoor(level(apply(made.document, { type: "deleteOpening", openingId: "d" })))).toBe(false);
  });

  it("never takes a daylit room's only window", () => {
    const planned = projectFromRooms({ ...STARTING_BRIEF, storeys: 1, houseShape: "rectangle" }, { id: "h", idPrefix: "h", now: "2026-12-22T00:00:00Z", name: "House", count: 4 });
    if (!planned.ok) throw new Error(planned.message);
    let placed = 0;
    for (const { document } of planned.project.plans.slice(1)) {
      for (const side of ["left", "right"] as const) {
        const made = addGarageOn(document, "g-", side, 1, "gabled");
        if (!made.ok) continue;
        placed++;
        const lit = new Set(windowRooms(made.document.levels[0]).values());
        const was = new Set(windowRooms(document.levels[0]).values());
        for (const r of Object.values(document.levels[0].rooms)) if (["bedroom", "living", "primary_bedroom", "kitchen_dining"].includes(r.type) && was.has(r.id)) expect(lit.has(r.id), r.name).toBe(true);
      }
    }
    expect(placed).toBeGreaterThan(0);
  });
});
