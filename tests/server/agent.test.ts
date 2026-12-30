import { describe, expect, it, vi } from "vitest";
import { createToolRegistry } from "@/domain/agent/registry";
import { furnitureTools } from "@/domain/agent/furnitureTools";
import { houseTools } from "@/domain/agent/houseTools";
import { builtinTools } from "@/domain/agent/tools";
import { projectFromRooms } from "@/domain/project/fromRooms";
import { lookTools } from "@/domain/agent/lookTools";
import { NEW_PROJECT_APPEARANCE } from "@/domain/project/schema";
import { DEFAULT_BRIEF } from "@/domain/brief/schema";
import { validateDocument } from "@/domain/commands";
import type { PlanDocument } from "@/domain/plan/types";
import { buildTemplatePlan, PROJECT_TEMPLATES } from "@/domain/project/templates";
import { AGENT_PHOTO_MAX_CHARS, agentRequestSchema } from "@/domain/agent/request";
import { runAgentTurn, type AgentClient, type AgentContentBlock, type AgentEvent, type AgentRequestParams, type AgentResponse } from "@/server/agent/loop";
import { addWall, level, newHouse, rooms } from "../helpers";

vi.mock("next/server", () => ({ connection: async () => undefined }));

const registry = createToolRegistry(builtinTools);

function house(): PlanDocument {
  let doc = newHouse(8, 10);
  doc = addWall(doc, "mid", [0.15, 5], [7.85, 5]);
  doc = addWall(doc, "split", [4, 5], [4, 9.85]);
  return doc;
}

const use = (id: string, name: string, input: unknown): AgentContentBlock => ({ type: "tool_use", id, name, input });
const toolTurn = (...blocks: AgentContentBlock[]): AgentResponse => ({ stop_reason: "tool_use", content: blocks, model: "test-model" });
const say = (text: string): AgentResponse => ({ stop_reason: "end_turn", content: [{ type: "text", text }], model: "test-model" });

/** A stand-in for the SDK: answers from a script and records every request. */
function scripted(...answers: Array<AgentResponse | ((params: AgentRequestParams) => AgentResponse)>) {
  const calls: AgentRequestParams[] = [];
  const queue = [...answers];
  const client: AgentClient = {
    async create(params) {
      calls.push(structuredClone(params));
      const next = queue.shift();
      if (!next) throw new Error("The script ran out");
      return typeof next === "function" ? next(params) : next;
    },
  };
  return { client, calls };
}

const run = (client: AgentClient, document: PlanDocument, text: string, extra: Partial<Parameters<typeof runAgentTurn>[0]> = {}) =>
  runAgentTurn({ client, model: "test-model", registry, document, brief: DEFAULT_BRIEF, text, idPrefix: "ag1-", ...extra });

describe("agent turn", () => {
  it("changes the plan through tools and reports exactly what changed", async () => {
    const doc = house();
    const [south, west] = rooms(doc);
    const { client, calls } = scripted(
      toolTurn(use("a", "rename_room", { roomId: south.id, name: "Studio" }), use("b", "set_room_type", { roomId: west.id, type: "bedroom" })),
      say("Renamed the south room and made the west room a bedroom."),
    );
    const events: AgentEvent[] = [];
    const result = await run(client, doc, "rename it and make the other a bedroom", { onEvent: (e) => events.push(e) });
    expect(result.stopped).toBe("done");
    expect(result.changes.map((c) => c.tool)).toEqual(["rename_room", "set_room_type"]);
    expect(level(result.document).rooms[south.id].name).toBe("Studio");
    expect(level(result.document).rooms[west.id].type).toBe("bedroom");
    expect(validateDocument(result.document)).toEqual([]);
    expect(result.reply).toMatch(/bedroom/);
    expect(events.filter((e) => e.type === "tool")).toHaveLength(2);
    // The model saw the plan summary with room ids, and the tool results came back in one user turn.
    expect(String(calls[0].messages.at(-1)!.content)).toContain(south.id);
    const results = calls[1].messages.at(-1)!.content as Array<{ type: string; tool_use_id: string }>;
    expect(results.map((r) => r.tool_use_id)).toEqual(["a", "b"]);
    expect(calls[0].tools.map((t) => t.name)).toContain("add_room");
  });

  it("makes a three bedroom bungalow five bedrooms over two floors, and is told the real count", async () => {
    const doc = buildTemplatePlan(PROJECT_TEMPLATES.find((t) => t.id === "bungalow-3")!, "t")!;
    const bedrooms = (d: PlanDocument) => d.levels.flatMap((l) => Object.values(l.rooms)).filter((r) => r.type === "bedroom" || r.type === "primary_bedroom").length;
    expect(bedrooms(doc)).toBe(3);
    const { client, calls } = scripted(toolTurn(use("a", "add_floor", { bedrooms: 2 })), say("Added a first floor with two bedrooms."));
    const result = await run(client, doc, "Make it five bedrooms over two floors");
    expect(result.document.levels).toHaveLength(2);
    expect(bedrooms(result.document)).toBe(5);
    expect(validateDocument(result.document)).toEqual([]);
    // The model answers from the tool's own count.
    expect(JSON.stringify(calls[1].messages.at(-1)!.content)).toContain("The house now has 5 bedrooms.");
    expect(result.changes[0].summary).toMatch(/bathroom/i);
  });

  it("gives a tool failure back to the model, which retries and succeeds", async () => {
    const doc = house();
    const south = rooms(doc)[0];
    const { client, calls } = scripted(
      toolTurn(use("a", "add_window", { roomId: south.id, side: "north" })),
      toolTurn(use("b", "add_window", { roomId: south.id, side: "south" })),
      say("Added a window on the south wall."),
    );
    const result = await run(client, doc, "add a window to the south room");
    const first = (calls[1].messages.at(-1)!.content as Array<{ is_error?: boolean; content: string }>)[0];
    expect(first.is_error).toBe(true);
    expect(first.content).toMatch(/isn't an outside wall/);
    expect(result.failures).toHaveLength(1);
    expect(result.changes).toHaveLength(1);
    expect(result.iterations).toBe(3);
  });

  it("rejects input that doesn't fit the tool, and unknown tools, as errors the model can read", async () => {
    const doc = house();
    const { client, calls } = scripted(toolTurn(use("a", "add_window", { roomId: "x" }), use("b", "paint_wall", {})), say("I couldn't do that."));
    const result = await run(client, doc, "paint it");
    const answers = calls[1].messages.at(-1)!.content as Array<{ is_error?: boolean; content: string }>;
    expect(answers.every((a) => a.is_error)).toBe(true);
    expect(answers[1].content).toMatch(/no tool called/);
    expect(result.changes).toEqual([]);
    expect(result.document).toBe(doc);
  });

  it("reports a request it can't carry out instead of pretending", async () => {
    const doc = house();
    const { client } = scripted(
      toolTurn(use("a", "report_unsupported", { request: "paint the kitchen blue", reason: "I can't change colours yet." })),
      say("I can't change colours yet, so the kitchen is as it was."),
    );
    const result = await run(client, doc, "paint the kitchen blue");
    expect(result.changes).toEqual([]);
    expect(result.unsupported).toEqual([{ request: "paint the kitchen blue", reason: "I can't change colours yet." }]);
    expect(result.document).toBe(doc);
  });

  it("lays the house out again, then works on the new house in the same turn", async () => {
    const full = createToolRegistry([...builtinTools, ...houseTools, ...furnitureTools]);
    const made = projectFromRooms(DEFAULT_BRIEF, { id: "p", idPrefix: "p", now: "", name: "Home", count: 1 });
    if (!made.ok) throw new Error(made.message);
    const doc = made.project.plans.find((p) => p.id === made.project.activePlanId)!.document;
    const { client, calls } = scripted(
      toolTurn(use("a", "replan_house", { bedrooms: 5, storeys: 2 })),
      (params) => {
        const [{ content }] = params.messages.at(-1)!.content as Array<{ content: string }>;
        const floors = JSON.parse(content).houseNow as Array<{ rooms: Array<{ id: string; type: string }> }>;
        const id = floors.flatMap((f) => f.rooms).find((r) => r.type === "primary_bedroom")!.id;
        return toolTurn(use("b", "add_furniture", { roomId: id, kind: "plant" }));
      },
      say("Your house now has five bedrooms over two floors."),
    );
    const result = await run(client, doc, "make it five bedrooms over two floors, with a plant in the main bedroom", { registry: full, sizing: { footprint: "auto" } });
    expect(result.failures).toEqual([]);
    expect(result.changes.map((c) => c.tool)).toEqual(["replan_house", "add_furniture"]);
    expect(result.brief).toMatchObject({ bedrooms: 5, storeys: 2 });
    expect(result.document.levels).toHaveLength(2);
    expect(validateDocument(result.document)).toEqual([]);
    expect(String(calls[0].messages.at(-1)!.content)).toContain('"streetSide":"south"');
  });

  it("stops at the iteration cap and says so, keeping what was done", async () => {
    const doc = house();
    const south = rooms(doc)[0];
    const loops = Array.from({ length: 5 }, (_, i) => toolTurn(use(`t${i}`, "rename_room", { roomId: south.id, name: `Name ${i}` })));
    const { client, calls } = scripted(...loops);
    const result = await run(client, doc, "keep going", { maxIterations: 3 });
    expect(result.stopped).toBe("iteration-cap");
    expect(calls).toHaveLength(3);
    expect(result.changes).toHaveLength(3);
    expect(result.reply).toMatch(/stopped after several steps/);
  });

  it("stops at the deadline", async () => {
    const doc = house();
    const { client, calls } = scripted(say("never asked"));
    const result = await run(client, doc, "hello", { deadlineMs: 0 });
    expect(result.stopped).toBe("timeout");
    expect(calls).toHaveLength(0);
    expect(result.reply).toMatch(/haven't changed anything/);
  });

  it("tells the model which of its earlier changes the house doesn't have", async () => {
    const { client, calls } = scripted(say("All right."));
    await run(client, house(), "and now?", {
      history: [
        { role: "user", text: "join them" },
        { role: "assistant", text: "Joined them.", outcome: "undone" },
        { role: "user", text: "add a study" },
        { role: "assistant", text: "Added a study.", outcome: "not-applied" },
      ],
    });
    const said = calls[0].messages.map((m) => String(m.content));
    expect(said[1]).toBe("Joined them.");
    expect(said[2]).toMatch(/^\[The user undid the change.*\]\s+add a study$/);
    expect(said[4]).toMatch(/^\[The change described above was never made/);
  });

  it("answers a question without changing the plan, and carries the chat history", async () => {
    const doc = house();
    const { client, calls } = scripted(say("The house has three rooms."));
    const result = await run(client, doc, "how many rooms?", { history: [{ role: "user", text: "hi" }, { role: "assistant", text: "Hello! What would you like to change?" }] });
    expect(result.document).toBe(doc);
    expect(result.changes).toEqual([]);
    expect(calls[0].messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
  });

  it("shows the model a photo sent with the turn, ahead of the plan and the request", async () => {
    const doc = house();
    const { client, calls } = scripted(say("I matched the white render."));
    await run(client, doc, "make it look like this", { photo: { mediaType: "image/jpeg", data: "AAAA" } });
    const opening = calls[0].messages.at(-1)!.content as Array<{ type: string; text?: string; source?: unknown }>;
    expect(opening[0]).toEqual({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: "AAAA" } });
    expect(opening[1].type).toBe("text");
    expect(opening[1].text).toContain("make it look like this");
  });

  it("refuses a photo that isn't base64 or is too large", () => {
    const base = { text: "hi", document: house(), brief: DEFAULT_BRIEF };
    expect(agentRequestSchema.safeParse({ ...base, photo: { mediaType: "image/jpeg", data: "AAAA" } }).success).toBe(true);
    expect(agentRequestSchema.safeParse({ ...base, photo: { mediaType: "image/gif", data: "AAAA" } }).success).toBe(false);
    expect(agentRequestSchema.safeParse({ ...base, photo: { mediaType: "image/jpeg", data: "not base64!" } }).success).toBe(false);
    expect(agentRequestSchema.safeParse({ ...base, photo: { mediaType: "image/jpeg", data: "A".repeat(AGENT_PHOTO_MAX_CHARS + 4) } }).success).toBe(false);
  });

  it("reads and changes the house-wide look, and returns it only when changed", async () => {
    const looks = createToolRegistry([...builtinTools, ...lookTools]);
    const { client, calls } = scripted(toolTurn(use("a", "set_house_look", { roofForm: "gabled", gables: "front" })), say("Gabled it."));
    const result = await runAgentTurn({ client, model: "test-model", registry: looks, document: house(), brief: DEFAULT_BRIEF, appearance: NEW_PROJECT_APPEARANCE, text: "gable to the street", idPrefix: "ag9-" });
    expect(result.appearance).toMatchObject({ roofForm: "gabled", gableFacing: "front", roof: "slate" });
    const opening = JSON.stringify(calls[0].messages[0].content);
    expect(opening).toMatch(/\\"look\\":\{\\"walls\\":\\"white_render\\"/);
    const { client: quiet } = scripted(say("It's hipped."));
    expect(await runAgentTurn({ client: quiet, model: "test-model", registry: looks, document: house(), brief: DEFAULT_BRIEF, appearance: NEW_PROJECT_APPEARANCE, text: "what roof is it?", idPrefix: "ag10-" })).not.toHaveProperty("appearance");
  });
});

