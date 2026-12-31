import { expect, test, type Page } from "@playwright/test";
import { freshHome, getDoc, openRoomPicker, openOutsideList } from "./support";

/**
 * The assistant in Refine, with its server route mocked: the plan it sends is
 * answered with the same plan and one room renamed, as the tool loop would.
 */
async function openRefine(page: Page) {
  await freshHome(page);
  await page.getByTestId("start-rooms").click();
  await openRoomPicker(page);
  await page.getByTestId("generate-layouts").click();
  await expect(page.getByTestId("concept-board").locator(".layout-card")).toHaveCount(5);
  await page.getByTestId(/^open-concept-/).click();
  await expect(page.getByTestId("step-refine")).toHaveAttribute("aria-current", "step");
}

const ndjson = (events: unknown[]) => events.map((e) => JSON.stringify(e)).join("\n") + "\n";

test("the assistant changes the plan, lists what it did, and undoes it", async ({ page }) => {
  await page.route("**/api/design/agent", async (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: { available: true } });
    const { document } = route.request().postDataJSON();
    const level = document.levels[0];
    const [id] = Object.keys(level.rooms);
    level.rooms[id].name = "Reading nook";
    const summary = `Renamed to "Reading nook".`;
    return route.fulfill({
      contentType: "application/x-ndjson",
      body: ndjson([
        { type: "thinking" },
        { type: "tool", name: "rename_room", ok: true, text: summary },
        {
          type: "result",
          result: {
            reply: "I've renamed that room.",
            document,
            changes: [{ tool: "rename_room", summary, roomIds: [id] }],
            failures: [],
            unsupported: [{ request: "paint it blue", reason: "I can't change colours yet." }],
            stopped: "done",
            iterations: 2,
          },
        },
      ]),
    });
  });
  await openRefine(page);
  await expect(page.getByTestId("chat-column")).toBeVisible();

  await page.getByTestId("assistant-input").fill("rename a room and paint it blue");
  await page.getByTestId("assistant-send").click();
  await expect(page.getByTestId("assistant-reply")).toHaveText("I've renamed that room.");
  await expect(page.getByTestId("assistant-changes")).toContainText("Reading nook");
  await expect(page.getByTestId("assistant-unsupported")).toContainText("paint it blue");
  const names = async () => (await getDoc(page)).levels[0] && Object.values((await getDoc(page)).levels[0].rooms).map((r) => r.name);
  // The change waits as a preview until accepted.
  await expect(page.getByTestId("assistant-pending")).toBeVisible();
  expect(await names()).not.toContain("Reading nook");
  await page.getByTestId("assistant-accept").click();
  expect(await names()).toContain("Reading nook");

  await page.getByTestId("assistant-undo").click();
  expect(await names()).not.toContain("Reading nook");
  await expect(page.getByTestId("assistant-redo")).toBeVisible();
  await page.getByTestId("assistant-redo").click();
  expect(await names()).toContain("Reading nook");
  // Keep saves the plan as a version, named after the request.
  await expect(page.getByTestId("version")).toHaveCount(0);
  await page.getByTestId("assistant-keep").click();
  await expect(page.getByTestId("assistant-keep")).toHaveCount(0);
  await expect(page.getByTestId("version")).toHaveCount(1);
  await expect(page.getByTestId("version")).toContainText("Rename a room and paint it blue");

  // Going back to a version is one step: undo returns to where you were.
  await page.getByTestId("assistant-undo").click();
  expect(await names()).not.toContain("Reading nook");
  await page.getByTestId("versions-menu").click();
  await page.getByTestId("version").click();
  expect(await names()).toContain("Reading nook");
  await page.keyboard.press("Control+z");
  expect(await names()).not.toContain("Reading nook");
});

test("a request that changes nothing says so", async ({ page }) => {
  await page.route("**/api/design/agent", async (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: { available: true } });
    const { document } = route.request().postDataJSON();
    return route.fulfill({
      contentType: "application/x-ndjson",
      body: ndjson([{ type: "result", result: { reply: "I can't do that yet.", document, changes: [], failures: [], unsupported: [], stopped: "done", iterations: 1 } }]),
    });
  });
  await openRefine(page);
  await page.getByTestId("assistant-input").fill("add a swimming pool");
  await page.getByTestId("assistant-input").press("Enter");
  await expect(page.getByTestId("assistant-no-changes")).toBeVisible();
  await expect(page.getByTestId("assistant-undo")).toHaveCount(0);
});

test("a turn waits as a preview on the plan; discard leaves the plan alone", async ({ page }) => {
  await page.route("**/api/design/agent", async (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: { available: true } });
    const { document } = route.request().postDataJSON();
    const level = document.levels[0];
    const [id] = Object.keys(level.rooms);
    level.rooms[id].name = "Reading nook";
    const summary = `Renamed to "Reading nook".`;
    return route.fulfill({
      contentType: "application/x-ndjson",
      body: ndjson([
        { type: "result", result: { reply: "Renamed it.", document, changes: [{ tool: "rename_room", summary, roomIds: [id] }], failures: [], unsupported: [], stopped: "done", iterations: 2 } },
      ]),
    });
  });
  await openRefine(page);
  await expect(page.getByTestId("chat-column")).toBeVisible();
  const names = async () => Object.values((await getDoc(page)).levels[0].rooms).map((r) => r.name);

  await page.getByTestId("assistant-input").fill("rename a room");
  await page.getByTestId("assistant-send").click();
  await expect(page.getByTestId("staged-banner")).toContainText("Assistant's changes");
  await expect(page.getByTestId("assistant-changes")).toContainText("Reading nook");
  await expect(page.getByTestId("assistant-input")).toBeDisabled();
  expect(await names()).not.toContain("Reading nook");
  await page.screenshot({ path: "test-results/turn-preview.png" });

  await page.getByTestId("assistant-discard").click();
  await expect(page.getByTestId("staged-banner")).toHaveCount(0);
  await expect(page.getByTestId("assistant-discarded")).toBeVisible();
  expect(await names()).not.toContain("Reading nook");

  await page.getByTestId("assistant-input").fill("rename a room");
  await page.getByTestId("assistant-send").click();
  await page.getByTestId("staged-apply").click();
  expect(await names()).toContain("Reading nook");
  await expect(page.getByTestId("assistant-undo").last()).toBeVisible();
  await page.screenshot({ path: "test-results/turn-accepted.png" });
});

test("without an AI key the chat says so and the quick chat still works", async ({ page }) => {
  await page.route("**/api/design/agent", (route) => route.fulfill({ status: 503, json: { available: false } }));
  await openRefine(page);
  await expect(page.getByTestId("assistant-unavailable")).toBeVisible();
  await expect(page.getByTestId("assistant-input")).toHaveCount(0);
  await expect(page.getByTestId("ai-input")).toBeEnabled();
});

test("the chat is beside the house on every step, and asking from another step opens the plan", async ({ page }) => {
  let asked = 0;
  await page.route("**/api/design/agent", async (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: { available: true } });
    asked++;
    const { document } = route.request().postDataJSON();
    return route.fulfill({
      contentType: "application/x-ndjson",
      body: ndjson([{ type: "result", result: { reply: "Nothing to change.", document, changes: [], failures: [], unsupported: [], stopped: "done", iterations: 1 } }]),
    });
  });
  await openRefine(page);
  for (const step of ["step-explore", "mode-finish", "step-requirements", "step-map"]) {
    // Layout's own pages show in Layout.
    if (step.startsWith("step-") && !(await page.getByTestId(step).isVisible())) await page.getByTestId("mode-plan").click();
    await page.getByTestId(step).click();
    await expect(page.getByTestId("chat-column")).toBeVisible();
    await expect(page.getByTestId("assistant-step-note")).toContainText("Floor plan");
    await expect(page.getByTestId("assistant-input")).toBeEnabled();
  }
  // Asked from Plot, the message opens the floor plan and goes to the assistant there.
  await page.getByTestId("assistant-input").fill("make the kitchen bigger");
  await page.getByTestId("assistant-input").press("Enter");
  await expect(page.getByTestId("step-refine")).toHaveAttribute("aria-current", "step");
  await expect(page.getByTestId("assistant-step-note")).toHaveCount(0);
  await expect.poll(() => asked).toBe(1);
});

test("before there are layouts, the chat says to generate them first", async ({ page }) => {
  await page.route("**/api/design/agent", (route) => route.fulfill({ json: { available: true } }));
  await freshHome(page);
  await page.getByTestId("start-rooms").click();
  await expect(page.getByTestId("chat-column")).toBeVisible();
  await expect(page.getByTestId("assistant-step-note")).toContainText("Generate layouts first");
  await expect(page.getByTestId("assistant-input")).toBeDisabled();
});

test("Exterior: pick a wall, add a porch, and the assistant hears about the wall", async ({ page }) => {
  let context: unknown = null;
  await page.route("**/api/design/agent", async (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: { available: true } });
    const body = route.request().postDataJSON();
    context = body.context;
    return route.fulfill({
      contentType: "application/x-ndjson",
      body: ndjson([{ type: "result", result: { reply: "Noted.", document: body.document, changes: [], failures: [], unsupported: [], stopped: "done", iterations: 1 } }]),
    });
  });
  await openRefine(page);
  await page.getByTestId("mode-exterior").click();
  await expect(page.getByTestId("add-outside")).toBeVisible();
  await expect(page.getByTestId("three-pane")).toBeVisible();
  // The tools and Plan's steps belong to Plan.
  await expect(page.getByTestId("plan-bar")).toHaveCount(0);

  await openOutsideList(page);
  await page.getByTestId("outside-wall").first().click();
  await expect(page.getByTestId("wall-settings")).toContainText("Front wall");
  await expect(page.getByTestId("chat-focus")).toContainText("Front wall");
  await page.getByTestId("add-porch").click();
  const elements = async () => Object.values(((await getDoc(page)).levels[0] as unknown as { elements?: Record<string, { kind: string }> }).elements ?? {}).map((e) => e.kind);
  await expect.poll(elements).toContain("porch");
  await expect(page.getByTestId("element-porch")).toBeVisible();

  await page.getByTestId("assistant-input").fill("brick on this wall");
  await page.getByTestId("assistant-send").click();
  await expect(page.getByTestId("assistant-reply")).toHaveText("Noted.");
  // The porch just added is what's picked.
  expect(context).toMatchObject({ tab: "exterior", focus: { kind: "element", label: "Porch on the front wall" } });

  // Interior shows the plan furnished, with the rooms to pick from.
  await page.getByTestId("mode-interior").click();
  await expect(page.getByTestId("interior-panel")).toBeVisible();
  await expect(page.getByTestId("three-pane")).toBeHidden();
  await page.getByTestId("interior-room").first().click();
  await expect(page.getByTestId("inspector")).toBeVisible();

  // Back to Plan, on the 2D plan.
  await page.getByTestId("mode-plan").click();
  await expect(page.getByTestId("step-refine")).toHaveAttribute("aria-current", "step");
  await expect(page.getByTestId("tool-wall")).toBeVisible();
});
