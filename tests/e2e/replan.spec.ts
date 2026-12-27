import { expect, test, type Page } from "@playwright/test";
import { agentRequestSchema } from "@/domain/agent/request";
import { agentRegistry } from "@/server/agent";
import type { AgentClient, AgentContentBlock } from "@/server/agent/loop";
import { agentStream } from "@/server/agent/stream";
import { freshHome, getDoc, getProject, openRoomPicker } from "./support";

/**
 * Asking the chat to change the house itself. Only Claude's answers are
 * scripted: the app's own request goes through the real turn and tools.
 */
const SCRIPT: Record<string, { name: string; input: Record<string, unknown> }> = {
  "add a porch": { name: "add_porch", input: {} },
  "make it five bedrooms over two floors": { name: "replan_house", input: { bedrooms: 5, storeys: 2 } },
};

function claudeAnswering(text: string): AgentClient {
  let turn = 0;
  return {
    async create() {
      const step = SCRIPT[text];
      const content: AgentContentBlock[] = turn++ === 0 ? [{ type: "tool_use", id: "t1", ...step }] : [{ type: "text", text: "Done." }];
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

test("the chat lays the house out again, keeps the outside, and one undo takes it back", async ({ page }) => {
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
