import { describe, expect, it } from "vitest";
import { agentRegistry } from "@/domain/agent/allTools";
import { planSummary } from "@/domain/agent/summary";
import { BRIEF_PRESETS } from "@/domain/brief/rooms";
import { presetBrief } from "@/domain/brief/schema";
import type { PlanDocument } from "@/domain/plan/types";
import { projectFromRooms } from "@/domain/project/fromRooms";
import { NEW_PROJECT_APPEARANCE } from "@/domain/project/schema";

const brief = presetBrief(BRIEF_PRESETS.find((p) => p.id === "family-4")!);
const made = projectFromRooms(brief, { id: "p", idPrefix: "p", now: "", name: "Home", count: 1 });
if (!made.ok) throw new Error(made.message);
const doc: PlanDocument = made.project.plans.find((p) => p.id === made.project.activePlanId)!.document;
const rooms = planSummary(doc, brief).floors.flatMap((f) => f.rooms);
function call(name: string, input: unknown) {
  const tool = agentRegistry.get(name)!;
  return tool.run({ document: doc, brief, appearance: NEW_PROJECT_APPEARANCE, idPrefix: "j-" }, tool.input.parse(input));
}

describe("which rooms can be joined", () => {
  it("is told to the assistant, both ways round, with a room across a hall left out", () => {
    for (const room of rooms) for (const name of room.sharesWallWith) expect(rooms.filter((r) => r.name === name).some((r) => r.sharesWallWith.includes(room.name)), `${room.name} and ${name}`).toBe(true);
    const ground = planSummary(doc, brief).floors[0].rooms;
    for (const a of ground)
      for (const b of ground) {
        if (a === b || a.sharesWallWith.includes(b.name)) continue;
        expect(call("merge_rooms", { roomA: a.id, roomB: b.id }), `${a.name} and ${b.name}`).toMatchObject({ ok: false });
      }
  });

  it("names only rooms that really join when two can't be, or one can't grow", () => {
    const ground = planSummary(doc, brief).floors[0].rooms;
    const refusals = [
      ...ground.flatMap((a) => ground.filter((b) => b !== a && !a.sharesWallWith.includes(b.name)).map((b) => ({ of: a, out: call("merge_rooms", { roomA: a.id, roomB: b.id }) }))),
      ...ground.map((a) => ({ of: a, out: call("improve_room", { roomId: a.id, goal: "make_larger" }) })),
    ].flatMap(({ of, out }) => (out.ok || !/joined with|can't be joined/.test(out.message) ? [] : [{ of, message: out.message }]));
    expect(refusals.length).toBeGreaterThan(0);
    for (const { of, message } of refusals) {
      const named = /could be joined with (.+) instead/.exec(message)?.[1].split(/, | or /) ?? [];
      if (!named.length) expect(message).toContain("don't offer to knock through");
      for (const name of named) {
        const other = ground.find((r) => r.name.toLowerCase() === name.toLowerCase())!;
        expect(call("merge_rooms", { roomA: of.id, roomB: other.id }), `${of.name} and ${name}`).toMatchObject({ ok: true });
      }
    }
  });
});
