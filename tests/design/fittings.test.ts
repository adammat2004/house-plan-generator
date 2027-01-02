import { describe, expect, it } from "vitest";
import { roomTools } from "@/domain/agent/roomTools";
import { furnishRoom } from "@/domain/furniture/furnish";
import { rectOverlapArea } from "@/domain/furniture/geometry";
import { furnitureRect } from "@/domain/furniture/geometry";
import { FITTING_LABEL, fittingKeys, fittingsFrom, fittingsIn } from "@/domain/interior/fittings";
import { migrateToCurrent } from "@/domain/plan/migrations";
import { INTERIOR_STYLES, roomFittingsSchema } from "@/domain/plan/schema";
import type { PlanDocument, RoomType } from "@/domain/plan/types";
import { apply, level, newHouse, reject, rooms } from "../helpers";

function house(type: RoomType): { doc: PlanDocument; roomId: string } {
  const doc = newHouse(6, 5);
  const roomId = rooms(doc)[0].id;
  return { doc: apply(doc, { type: "updateRoom", roomId, changes: { type } }), roomId };
}
function furnished(type: RoomType, style: (typeof INTERIOR_STYLES)[number]) {
  const { doc, roomId } = house(type);
  return furnishRoom(level(doc), roomId, "t", { dress: style })!.items;
}
const tool = roomTools.find((t) => t.name === "set_room_fittings")!;

describe("a room's fittings", () => {
  it("keeps what's chosen, adds to it, and goes back to the style's own", () => {
    const { doc, roomId } = house("kitchen");
    const one = apply(doc, { type: "updateRoom", roomId, changes: { fittings: { doors: "shaker" } } });
    const two = apply(one, { type: "updateRoom", roomId, changes: { fittings: { tap: "bridge" } } });
    expect(level(two).rooms[roomId].fittings).toEqual({ doors: "shaker", tap: "bridge" });
    const back = apply(two, { type: "updateRoom", roomId, changes: { fittings: { doors: null, tap: null } } });
    expect(level(back).rooms[roomId]).toEqual(level(doc).rooms[roomId]);
    expect(fittingsIn(level(two).rooms[roomId], "modern").doors).toBe("shaker");
  });

  it("refuses a choice there isn't", () => {
    const { doc, roomId } = house("kitchen");
    expect(reject(doc, { type: "updateRoom", roomId, changes: { fittings: { doors: "velvet" as never } } }).length).toBeGreaterThan(0);
  });

  it("names every choice, and has one of each for every style", () => {
    for (const [part, schema] of Object.entries(roomFittingsSchema.shape)) {
      expect(Object.keys(FITTING_LABEL[part as keyof typeof FITTING_LABEL]).sort()).toEqual([...schema.unwrap().options].sort());
      for (const style of INTERIOR_STYLES) expect(schema.safeParse(fittingsIn({}, style)[part as keyof typeof FITTING_LABEL]).success).toBe(true);
    }
  });

  it("offers a kitchen its doors and a bathroom its tiles", () => {
    expect(fittingKeys("kitchen", new Set(["kitchen_run"]))).toContain("splashback");
    expect(fittingKeys("bathroom", new Set(["bath"]))).toContain("tiles");
    expect(fittingKeys("bathroom", new Set(["bath"]))).not.toContain("doors");
    expect(fittingKeys("bedroom", new Set(["bed_double"]))).toEqual([]);
  });

  it("opens a plan from before there were any", () => {
    const { doc } = house("kitchen");
    const old = { ...structuredClone(doc), schemaVersion: 16 };
    expect(migrateToCurrent(old)).toEqual({ ok: true, value: doc });
  });

  it("leaves out what an AI makes up", () => {
    expect(fittingsFrom([{ part: "doors", choice: "reeded" }, { part: "tap", choice: "gold swan" }])).toEqual({ doors: "reeded" });
  });
});

describe("set_room_fittings", () => {
  it("changes a bathroom's tiles, and refuses a bedroom", () => {
    const { doc, roomId } = house("bathroom");
    const done = tool.run({ document: doc, idPrefix: "a" } as never, { roomId, tiles: "green_zellige", tileHeight: "full" } as never) as { ok: boolean; document: PlanDocument };
    expect(done.ok).toBe(true);
    expect(level(done.document).rooms[roomId].fittings).toEqual({ tiles: "green_zellige", tileHeight: "full" });
    const bed = house("bedroom");
    expect(tool.run({ document: bed.doc, idPrefix: "a" } as never, { roomId: bed.roomId, tiles: "green_zellige" } as never)).toMatchObject({ ok: false });
  });
});

describe("setting out a kitchen and a bathroom", () => {
  it("puts different things on the worktop, clear of each other", () => {
    for (const style of INTERIOR_STYLES) {
      const wares = furnished("kitchen", style).filter((f) => f.kind === "kitchenware");
      expect(wares.length, style).toBeGreaterThan(1);
      expect(new Set(wares.map((w) => w.design)).size, style).toBe(wares.length);
      for (const a of wares) for (const b of wares) if (a !== b) expect(rectOverlapArea(furnitureRect(a), furnitureRect(b))).toBeLessThan(1e-6);
    }
  });
  it("hangs towels in a bathroom", () => {
    expect(furnished("bathroom", "modern").map((f) => f.kind)).toContain("towel_rail");
  });
});
