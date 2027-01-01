import { describe, expect, it } from "vitest";
import { agentRegistry } from "@/domain/agent/allTools";
import { DEFAULT_BRIEF } from "@/domain/brief/schema";
import { roomFacts } from "@/domain/interior/roomDesign";
import { runAgentTurn, type AgentClient } from "@/server/agent/loop";
import { designRoom } from "@/server/interiorDesigner";
import { apply, newHouse, rooms } from "../helpers";

const plan = () => {
  const doc = newHouse(6, 6);
  const [room] = rooms(doc);
  return { doc: apply(doc, { type: "updateRoom", roomId: room.id, changes: { type: "living" } }), id: room.id };
};

describe("designRoom", () => {
  it("sends the room and the wishes, and hands back the design", async () => {
    const { doc, id } = plan();
    const design = { style: "cosy" };
    let sent = "";
    const client = { beta: { messages: { parse: async (params: { messages: unknown }) => ((sent = JSON.stringify(params.messages)), { stop_reason: "end_turn", parsed_output: design }) } } };
    const reply = await designRoom({ wishes: "lots of oak", style: null, room: roomFacts(doc, id)!, soFar: [] }, client as never);
    expect(reply).toEqual({ ok: true, design });
    expect(sent).toContain("lots of oak");
  });

  it("says to try again when the answer is cut off, and to skip what's declined", async () => {
    const { doc, id } = plan();
    const answering = (stop_reason: string) => ({ beta: { messages: { parse: async () => ({ stop_reason, parsed_output: null }) } } }) as never;
    const request = { wishes: "", style: null, room: roomFacts(doc, id)!, soFar: [] };
    expect(await designRoom(request, answering("max_tokens"))).toMatchObject({ ok: false, next: "retry" });
    expect(await designRoom(request, answering("refusal"))).toMatchObject({ ok: false, next: "skip" });
  });
});

describe("design_interior in the chat", () => {
  it("hands the rooms to the editor and changes nothing itself", async () => {
    const { doc } = plan();
    const answers = [
      { stop_reason: "tool_use", content: [{ type: "tool_use", id: "t", name: "design_interior", input: { wishes: "like a beach house" } }] },
      { stop_reason: "end_turn", content: [{ type: "text", text: "I've started." }] },
    ];
    const client: AgentClient = { create: async () => answers.shift()! };
    const result = await runAgentTurn({ client, model: "m", registry: agentRegistry, document: doc, brief: DEFAULT_BRIEF, text: "design the inside", idPrefix: "t" });
    expect(result.background).toEqual({ wishes: "like a beach house" });
    expect(result.changes).toEqual([]);
    expect(result.document).toBe(doc);
  });
});
