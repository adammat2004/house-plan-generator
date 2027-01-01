import { describe, expect, it } from "vitest";
import { carryExterior } from "@/domain/agent/carryOver";
import { exteriorFacts } from "@/domain/design/exteriorFacts";
import { DEFAULT_APPEARANCE } from "@/domain/project/schema";
import { layoutFaults } from "@/domain/agent/knockOns";
import { applyCommand, validateDocument } from "@/domain/commands";
import { raiseExtension } from "@/domain/design/extensionStoreys";
import { reached } from "@/domain/design/moveDoors";
import { extensionStoreys, storeysOf } from "@/domain/exterior/extensions";
import { furnitureInRoom } from "@/domain/furniture/layout";
import type { PlanDocument } from "@/domain/plan/types";
import { projectFromRooms } from "@/domain/project/fromRooms";
import { STARTING_BRIEF } from "@/home/drafts";

function house(): PlanDocument {
  const made = projectFromRooms({ ...STARTING_BRIEF, storeys: 2, houseShape: "rectangle", bedrooms: 3 } as never, { id: "p", idPrefix: "p", now: "2026-01-01T00:00:00Z", name: "House", count: 1 });
  if (!made.ok) throw new Error(made.message);
  return made.project.plans.at(-1)!.document;
}

/** Every place an extension this wide goes on the ground floor. */
function extended(doc: PlanDocument, width: number): PlanDocument[] {
  const ground = doc.levels[0];
  return ground.envelope.wallIds.flatMap((wallId) => {
    const w = ground.walls[wallId];
    const [a, b] = [ground.vertices[w.startVertexId], ground.vertices[w.endVertexId]];
    const spare = Math.hypot(a.x - b.x, a.y - b.y) - width - 0.6;
    return [0, 0.5, 1].flatMap((at) => {
      const r = spare < 0 ? null : applyCommand(doc, { type: "addExtension", extension: { id: "x", wallId, width, offset: 0.3 + spare * at } });
      return r?.ok ? [r.document] : [];
    });
  });
}

describe("raising an extension on a house with rooms", () => {
  it("gives the new storey a furnished room that can be walked to, wherever it stands", () => {
    const all = extended(house(), 4.8);
    expect(all.length).toBeGreaterThan(5);
    const texts = all.map((doc, i) => {
      const up = raiseExtension(doc, "x", 2, `t${i}`);
      if (!up.ok) return "";
      expect(validateDocument(up.document)).toEqual([]);
      const level = up.document.levels[1];
      const hall = Object.values(level.rooms).find((r) => r.type === "hall")!;
      const before = reached(doc.levels[1], hall.id);
      const now = reached(level, hall.id);
      expect([...before].every((id) => now.has(id))).toBe(true);
      expect(now.has(up.roomIds[0])).toBe(true);
      expect(furnitureInRoom(level, up.roomIds[0]).length).toBeGreaterThan(0);
      // Said as it is, and nothing left dark that had a window.
      expect([...layoutFaults(up.document)].filter(([k]) => k.endsWith(":dark") && !layoutFaults(doc).has(k))).toEqual([]);
      return up.text;
    });
    expect(texts.some((t) => /opens off Landing\./.test(t))).toBe(true);
    expect(texts.some((t) => /runs on past/.test(t))).toBe(true);
  });

  it("says so when the only room behind it is a bathroom", () => {
    const said = extended(house(), 3).map((doc, i) => raiseExtension(doc, "x", 2, `t${i}`)).flatMap((r) => (r.ok && /off Bathroom/.test(r.text) ? [r.text] : []));
    expect(said.length).toBeGreaterThan(0);
    expect(said[0]).toContain("Slide the extension along");
  });

  it("takes a storey back off", () => {
    const up = raiseExtension(extended(house(), 4.8)[0], "x", 2, "t");
    if (!up.ok) throw new Error(up.issues[0].message);
    const down = raiseExtension(up.document, "x", 1, "u");
    expect(down.ok && storeysOf(down.document, "x")).toBe(1);
    expect(down.ok && down.text).toBe("");
    expect(down.ok && extensionStoreys(down.document, "x")).toHaveLength(1);
  });
});

describe("a taller extension elsewhere", () => {
  const tall = () => {
    const up = raiseExtension(extended(house(), 4.8)[1], "x", 2, "t", { roof: { form: "gabled" } });
    if (!up.ok) throw new Error(up.issues[0].message);
    return up.document;
  };

  it("goes back on with both storeys when the house is laid out again", () => {
    const out = carryExterior(tall(), house(), "c", "gabled", null);
    expect(out.lost.filter((l) => /extension/.test(l))).toEqual([]);
    const [x] = Object.values(out.document.levels[0].extensions!);
    expect(storeysOf(out.document, x.id)).toBe(2);
    expect(out.rooms).toHaveLength(2);
    expect(validateDocument(out.document)).toEqual([]);
  });

  it("is told of with its storeys in photo prompts", () => {
    const doc = tall();
    expect(exteriorFacts(doc, DEFAULT_APPEARANCE)!.sections).toMatchObject([{ kind: "extension", storeys: 2 }]);
  });
});
