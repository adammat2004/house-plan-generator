import { expect, test, type Page } from "@playwright/test";
import { sameOutside } from "@/domain/agent/keepOutside";
import { roomAtPoint } from "@/domain/design/analysis";
import { backDirection, halfExtents } from "@/domain/furniture/geometry";
import { furnitureIssues } from "@/domain/furniture/issues";
import type { PlanDocument } from "@/domain/plan/types";
import { agentRequestSchema } from "@/domain/agent/request";
import { agentRegistry } from "@/server/agent";
import type { AgentClient, AgentContentBlock } from "@/server/agent/loop";
import { agentStream } from "@/server/agent/stream";
import { freshHome, getDoc, getProject, openRoomPicker } from "./support";

interface Step {
  name: string;
  input: Record<string, unknown>;
}
/** The rooms Claude is told about, for picking ids as it would. */
const roomsTold = (message: string) => [...message.matchAll(/"id":"([^"]+)","name":"([^"]+)"/g)].map(([, id, name]) => ({ id, name }));

/**
 * Asking the chat to change the house itself. Only Claude's answers are
 * scripted: the app's own request goes through the real turn and tools.
 */
const SCRIPT: Record<string, (message: string) => Step> = {
  "add a porch": () => ({ name: "add_porch", input: {} }),
  "make it five bedrooms over two floors": () => ({ name: "replan_house", input: { bedrooms: 5, storeys: 2 } }),
  "add another bedroom": () => ({ name: "replan_house", input: { bedrooms: 4 } }),
  "make the floor plan more open plan": (message) => {
    const of = (name: RegExp) => roomsTold(message).find((r) => name.test(r.name))!.id;
    return { name: "merge_rooms", input: { roomA: of(/^Kitchen/), roomB: of(/^Living/) } };
  },
};

function claudeAnswering(text: string): AgentClient {
  let turn = 0;
  return {
    async create({ messages }) {
      const content: AgentContentBlock[] = turn++ === 0 ? [{ type: "tool_use", id: "t1", ...SCRIPT[text](String(messages.at(-1)?.content)) }] : [{ type: "text", text: "Done." }];
      return { stop_reason: turn === 1 ? "tool_use" : "end_turn", content, model: "scripted" };
    },
  };
}

async function ask(page: Page, text: string) {
  const replies = page.getByTestId("assistant-reply");
  const before = await replies.count();
  await page.getByTestId("assistant-input").fill(text);
  await page.getByTestId("assistant-send").click();
  await expect(replies).toHaveCount(before + 1);
}

/** A generated house open in the editor, with the chat's turns scripted. */
async function openGeneratedHouse(page: Page) {
  let turns = 0;
  await page.route("**/api/design/agent", async (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: { available: true } });
    const request = agentRequestSchema.parse(route.request().postDataJSON());
    const stream = agentStream(request, { client: claudeAnswering(request.text), registry: agentRegistry, model: "scripted", idPrefix: `ag${++turns}` });
    return route.fulfill({ contentType: "application/x-ndjson", body: await new Response(stream).text() });
  });
  await freshHome(page);
  await page.getByTestId("start-rooms").click();
  await openRoomPicker(page);
  await page.getByTestId("generate-layouts").click();
  await expect(page.getByTestId("concept-board").locator(".layout-card")).toHaveCount(5);
  await page.getByTestId(/^open-concept-/).click();
}

test("the chat lays the house out again, keeps the outside, and one undo takes it back", async ({ page }) => {
  await openGeneratedHouse(page);
  const house = async () => {
    const { levels } = await getDoc(page);
    const rooms = levels.flatMap((l) => Object.values(l.rooms));
    const elements = levels.flatMap((l) => Object.values((l as unknown as { elements?: Record<string, { kind: string }> }).elements ?? {}));
    return {
      floors: levels.length,
      bedrooms: rooms.filter((r) => r.type === "bedroom" || r.type === "primary_bedroom").length,
      porches: elements.filter((e) => e.kind === "porch").length,
      brief: (await getProject(page)).brief.bedrooms,
    };
  };
  await ask(page, "add a porch");
  await page.getByTestId("assistant-accept").click();
  const before = await house();
  expect(before).toMatchObject({ floors: 1, porches: 1 });

  await ask(page, "make it five bedrooms over two floors");
  await expect(page.getByTestId("assistant-changes").last()).toContainText("5 bedrooms");
  expect(await house()).toEqual({ floors: 2, bedrooms: 5, porches: 1, brief: 5 });

  await page.getByTestId("assistant-undo").last().click();
  expect(await house()).toEqual(before);
});

test("adding a bedroom leaves the outside of the house as it was", async ({ page }) => {
  await openGeneratedHouse(page);
  await ask(page, "add a porch");
  await page.getByTestId("assistant-accept").click();
  const before = (await getDoc(page)) as unknown as PlanDocument;
  await ask(page, "add another bedroom");
  await expect(page.getByTestId("assistant-changes").last()).toContainText("4 bedrooms");
  await expect(page.getByTestId("assistant-changes").last()).toContainText("The front door is where it was, and opens into the utility room now.");
  const after = (await getDoc(page)) as unknown as PlanDocument;
  expect(sameOutside(before, after)).not.toBeNull();
  const porch = (doc: PlanDocument) => Object.values(doc.levels[0].elements ?? {}).map((e) => [e.kind, e.offset]);
  expect(porch(after)).toEqual(porch(before));
});

test("opening the kitchen up to the living room leaves a kitchen that works", async ({ page }) => {
  await openGeneratedHouse(page);
  const plan = async () => (await getDoc(page)) as unknown as PlanDocument;
  const before = await plan();
  await ask(page, "make the floor plan more open plan");
  await page.getByTestId("assistant-accept").click();
  const after = await plan();
  const [ground] = after.levels;
  expect(Object.keys(ground.rooms)).toHaveLength(Object.keys(before.levels[0].rooms).length - 1);

  const units = Object.values(ground.furniture).find((f) => f.kind === "kitchen_run")!;
  const back = backDirection(units.rotation);
  const half = halfExtents(units);
  const roomId = roomAtPoint(ground, units.position)!;
  expect(ground.rooms[roomId]).toMatchObject({ type: "kitchen_dining", name: expect.stringMatching(/Kitchen.*Living/) });
  const behind = { x: units.position.x + back.x * (half.x + 0.2), y: units.position.y + back.y * (half.y + 0.2) };
  expect(roomAtPoint(ground, behind)).not.toBe(roomId);
  expect(furnitureIssues(ground).size).toBe(0);

  await page.getByTestId("assistant-undo").last().click();
  expect(await plan()).toEqual(before);
});
