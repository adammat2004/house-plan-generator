import { describe, expect, it } from "vitest";
import { addOn } from "@/domain/agent/exteriorTools";
import { madeByStyle, restyleHouse } from "@/domain/agent/houseStyle";
import { lookTools } from "@/domain/agent/lookTools";
import { DEFAULT_BRIEF } from "@/domain/brief/schema";
import { validateDocument } from "@/domain/commands";
import { renderPrompt, renderViewFor } from "@/domain/design/renderRequest";
import { compassSide, rearSideOf } from "@/domain/exterior/facing";
import { SHUTTER_GAP, shutterWidth } from "@/domain/exterior/windowShape";
import { deriveLevelGeometry } from "@/domain/geometry/derive";
import type { PlanDocument } from "@/domain/plan/types";
import { EXTERIOR_PRESET_GROUPS, EXTERIOR_PRESET_IDS, EXTERIOR_PRESETS, matchingPreset, setExteriorAppearance } from "@/domain/project/exterior";
import { projectFromRooms } from "@/domain/project/fromRooms";
import { DEFAULT_APPEARANCE, NEW_PROJECT_APPEARANCE, type Appearance } from "@/domain/project/schema";
import { buildBuildingModel } from "@/editor/rendering/three/buildingModel";
import { roofTop } from "@/editor/rendering/three/roofModel";
import { trimsOf } from "@/editor/rendering/three/trims";
import { createEditorActions, createEditorStores } from "@/editor/state/stores";
import { outsideBriefs, type OutsideStart } from "@/home/drafts";
import { newHouse } from "../helpers";

const NOW = "2027-01-01T00:00:00.000Z";
/** A house as Home makes it for someone who clicks a style. */
const project = (start: Partial<OutsideStart> = {}) => {
  const outside: OutsideStart = { shape: "rectangle", size: "medium", storeys: 2, ...start };
  for (const brief of outsideBriefs(outside)) {
    const made = projectFromRooms(brief, { id: "p", idPrefix: "p-", now: NOW, count: 1, name: "House" });
    if (made.ok && made.project.plans.every((x) => x.id !== made.project.activePlanId || x.document.levels.length === outside.storeys)) return made.project;
  }
  throw new Error("no house");
};
const HOUSES = { "two storeys": project(), "one storey": project({ storeys: 1 }), "L-shape": project({ shape: "L" }) };
const docOf = (p: ReturnType<typeof project>): PlanDocument => p.plans.find((x) => x.id === p.activePlanId)!.document;
const two = docOf(HOUSES["two storeys"]);
const elements = (doc: PlanDocument) => doc.levels.flatMap((l) => Object.values(l.elements ?? {}));
const kinds = (doc: PlanDocument) => elements(doc).map((e) => e.kind);
const modelOf = (doc: PlanDocument, look: Appearance) =>
  buildBuildingModel(doc, { cutaway: false, roof: true, dimensions: false, landscape: false, furniture: false, roofForm: look.roofForm, roofPitch: look.roofPitch, gableFacing: look.gableFacing, roofProfile: look.roofProfile, eaves: look.eaves });

describe("putting a whole style on a house", () => {
  it("lists every style once in the groups people pick from", () => {
    expect(EXTERIOR_PRESET_GROUPS.flatMap((g) => g.ids).sort()).toEqual([...EXTERIOR_PRESET_IDS].sort());
  });

  for (const [name, p] of Object.entries(HOUSES))
    it(`gives a sound house in every style: ${name}`, () => {
      for (const id of EXTERIOR_PRESET_IDS) {
        const { document, appearance } = restyleHouse(docOf(p), NEW_PROJECT_APPEARANCE, id, "s-");
        expect(validateDocument(document), id).toEqual([]);
        expect(matchingPreset(appearance), id).toBe(id);
        expect(document.levels.map((l) => l.rooms), id).toEqual(docOf(p).levels.map((l) => l.rooms));
        if (EXTERIOR_PRESETS[id].parts?.porch) expect(kinds(document), id).toContain("porch");
      }
    });

  it("builds what makes each style what it is", () => {
    const made = (id: (typeof EXTERIOR_PRESET_IDS)[number]) => elements(restyleHouse(two, undefined, id, "s-").document);
    expect(made("neoclassical")).toMatchObject([{ kind: "porch", style: "portico" }]);
    expect(made("french_chateau").filter((e) => e.kind === "dormer").length).toBeGreaterThan(0);
    expect(made("ski_chalet").map((e) => e.kind)).toContain("balcony");
    expect(made("japanese")).toMatchObject([{ kind: "porch", style: "veranda" }]);
  });

  it("faces only the ground floor in stone under a chalet, and not a house of one storey", () => {
    const faced = (doc: PlanDocument) => doc.levels.map((l) => Object.values(l.walls).some((w) => w.finish === "stone"));
    expect(faced(restyleHouse(two, undefined, "ski_chalet", "s-").document)).toEqual([true, false]);
    expect(faced(restyleHouse(docOf(HOUSES["one storey"]), undefined, "ski_chalet", "s-").document)).toEqual([false]);
  });

  it("leaves nothing of one style behind in the next", () => {
    for (const id of EXTERIOR_PRESET_IDS) {
      const first = restyleHouse(two, undefined, id, "a-");
      const plain = restyleHouse(first.document, first.appearance, "modern", "b-").document;
      expect(elements(plain), id).toEqual([]);
      expect(plain.levels.map((l) => Object.values(l.walls).map((w) => w.finish)), id).toEqual(two.levels.map((l) => Object.values(l.walls).map((w) => w.finish)));
      expect(plain.levels.flatMap((l) => Object.values(l.openings)).filter((o) => o.kind === "window" && (o.shutters || o.shape)), id).toEqual([]);
    }
  });

  it("leaves a basement alone", () => {
    const basement = { ...two.levels[0], id: "basement", elevation: -2.8, elements: {} };
    const { document } = restyleHouse({ ...two, basement } as PlanDocument, undefined, "ski_chalet", "s-");
    expect(document.basement).toEqual(basement);
  });

  it("keeps what people built themselves", () => {
    const left = compassSide("left", rearSideOf(two.levels[0]));
    const own = addOn(two, "mine-", 0, "chimney", left, (wallId, offset) => ({ kind: "chimney", wallId, offset, width: 0.9, depth: 0.6 }), 0.9, false);
    if (!own.ok || own.kind !== "change") throw new Error("no chimney");
    const chateau = restyleHouse(own.document, undefined, "french_chateau", "a-");
    const after = restyleHouse(chateau.document, chateau.appearance, "modern", "b-").document;
    expect(elements(after)).toEqual(elements(own.document));
    expect(elements(after).some((e) => madeByStyle(e.id))).toBe(false);
  });

  it("hangs shutters only where there's bare wall for them", () => {
    for (const p of Object.values(HOUSES)) {
      const { document } = restyleHouse(docOf(p), undefined, "southern_mansion", "s-");
      for (const level of document.levels) {
        const axes = deriveLevelGeometry(level).axes;
        for (const w of Object.values(level.openings)) {
          if (w.kind !== "window" || !w.shutters) continue;
          const out = SHUTTER_GAP + shutterWidth(w.width);
          expect(w.offset - out).toBeGreaterThanOrEqual(0);
          expect(w.offset + w.width + out).toBeLessThanOrEqual(axes.get(w.wallId)!.length);
          for (const o of Object.values(level.openings)) if (o.id !== w.id && o.wallId === w.wallId) expect(o.offset >= w.offset + w.width + out || o.offset + o.width <= w.offset - out).toBe(true);
        }
      }
    }
  });

  it("is one step to undo in the editor, house and look together", () => {
    const stores = createEditorStores(HOUSES["two storeys"]);
    const actions = createEditorActions(stores);
    const before = [stores.documents.getState().history.present, stores.project.getState().appearance ?? DEFAULT_APPEARANCE];
    actions.applyExteriorPreset("french_chateau");
    expect(kinds(stores.documents.getState().history.present)).toContain("dormer");
    actions.undoOutside();
    expect([stores.documents.getState().history.present, stores.project.getState().appearance]).toEqual(before);
    actions.redoOutside();
    expect(kinds(stores.documents.getState().history.present)).toContain("dormer");
    expect(stores.project.getState().appearance?.roofProfile).toBe("mansard");
  });
});

describe("the roofs and trims the styles need", () => {
  const hipped: Appearance = { ...NEW_PROJECT_APPEARANCE, roof: "slate", roofForm: "hipped", roofPitch: 30 };

  it("keeps a roof profile only on a hipped roof", () => {
    const mansard = setExteriorAppearance(hipped, { roofProfile: "mansard" });
    expect(mansard.roofProfile).toBe("mansard");
    expect(setExteriorAppearance(mansard, { roofForm: "gabled" }).roofProfile).toBeUndefined();
  });

  it("draws the plain roof exactly as before, and each profile and eaves differently", () => {
    const roofs = (look: Partial<Appearance>) => JSON.stringify(modelOf(newHouse(), { ...hipped, ...look }).roofs);
    const all = [roofs({}), roofs({ roofProfile: "mansard" }), roofs({ roofProfile: "gablet" }), roofs({ eaves: "deep" }), roofs({ eaves: "slim" })];
    expect(new Set(all).size).toBe(all.length);
  });

  it("runs the walls up past a flat roof with slim eaves", () => {
    const parapet = (eaves?: "slim") => modelOf(newHouse(), { ...NEW_PROJECT_APPEARANCE, roof: "membrane", roofForm: "flat", ...(eaves ? { eaves } : {}) }).boxes.filter((b) => b.kind === "parapet");
    const [usual, slim] = [parapet(), parapet("slim")];
    expect(slim).toHaveLength(usual.length);
    expect(slim[0].z0).toBeLessThan(usual[0].z0);
    expect(slim[0].z0 + slim[0].height).toBeCloseTo(usual[0].z0 + usual[0].height, 6);
  });

  it("raises gables over the hips of a Japanese roof", () => {
    const top = (look: Partial<Appearance>) => roofTop(modelOf(newHouse(), { ...hipped, ...look }).roofs ?? []);
    expect(top({ roofProfile: "gablet" })).toBeGreaterThanOrEqual(top({}) - 1e-6);
  });

  it("trims only the houses that ask for it", () => {
    const flat: Appearance = { ...NEW_PROJECT_APPEARANCE, roof: "membrane", roofForm: "flat" };
    const count = (look: Appearance) => trimsOf(modelOf(newHouse(), look), look).length;
    expect(count(flat)).toBe(0);
    expect(count({ ...flat, trim: "classical" })).toBeGreaterThan(0);
    expect(count({ ...hipped, trim: "rafters" })).toBeGreaterThan(0);
  });
});

describe("asking for a style", () => {
  const ask = (input: unknown, appearance: Appearance = NEW_PROJECT_APPEARANCE) => {
    const tool = lookTools.find((t) => t.name === "set_house_look")!;
    return tool.run({ document: two, brief: DEFAULT_BRIEF, appearance, idPrefix: "c-" }, tool.input.parse(input));
  };

  it("builds the style and says what it built", () => {
    const out = ask({ preset: "neoclassical" });
    expect(out).toMatchObject({ ok: true, appearance: { exteriorStyle: "neoclassical", trim: "classical" }, summary: "Gave the house the “Neoclassical villa” style (with a portico)." });
  });

  it("sets a roof profile, eaves and trim on their own, and explains when it can't", () => {
    expect(ask({ roofForm: "hipped", roof: "slate", roofProfile: "mansard", eaves: "slim", trim: "classical" })).toMatchObject({ ok: true, appearance: { roofProfile: "mansard", eaves: "slim", trim: "classical" } });
    expect(ask({ roofForm: "gabled", roof: "slate", roofProfile: "mansard" })).toMatchObject({ ok: false });
  });

  it("describes the style to the photo maker", () => {
    const prompt = (id: (typeof EXTERIOR_PRESET_IDS)[number]) => {
      const { document, appearance } = restyleHouse(two, undefined, id, "s-");
      return renderPrompt(renderViewFor(document, { kind: "exterior" }, appearance)!, "modern");
    };
    expect(prompt("french_chateau")).toMatch(/mansard/);
    expect(prompt("japanese")).toMatch(/hip-and-gable/);
  });
});
