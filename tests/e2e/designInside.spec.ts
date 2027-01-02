import { expect, test, type Page } from "@playwright/test";
import { freshHome, getDoc, openRoomPicker } from "./support";

/**
 * Designing the inside in the background, with the AI's route mocked: each
 * room's answer is let go by the test, so there's always time to do
 * something else meanwhile.
 */
const DESIGN = { style: "cosy", walls: "forest", floor: { material: "boards", tone: "dark" }, fittings: [], looks: [], extras: [], leaveOut: [], note: "Deep green and snug." };

async function openInside(page: Page) {
  await freshHome(page);
  await page.getByTestId("start-rooms").click();
  await openRoomPicker(page);
  await page.getByTestId("generate-layouts").click();
  await expect(page.getByTestId("concept-board").locator(".layout-card")).toHaveCount(5);
  await page.getByTestId(/^open-concept-/).click();
  await page.getByTestId("mode-interior").click();
}

const painted = async (page: Page) => Object.values((await getDoc(page)).levels[0].rooms).filter((r) => (r as { wallColour?: string }).wallColour === "forest").length;

test("the inside is designed while the user edits, and carries on after a reload", async ({ page }) => {
  const held: Array<() => void> = [];
  let open = false;
  let asked = 0;
  await page.route("**/api/design/agent", (route) => route.fulfill({ json: { available: true } }));
  await page.route("**/api/design/interior", async (route) => {
    asked++;
    if (!open) await new Promise<void>((resolve) => held.push(resolve));
    await route.fulfill({ json: { ok: true, design: DESIGN } }).catch(() => {});
  });
  await openInside(page);
  await page.getByTestId("interior-design-ai").click();
  await page.getByTestId("design-inside-wishes").fill("green and snug");
  await page.getByTestId("design-inside-start").click();
  const status = page.getByTestId("interior-job-status");
  await expect(status).toContainText("Designing 0 of");
  // One room sets the look; then several at once.
  await expect.poll(() => held.length).toBe(1);
  held.shift()!();
  await expect.poll(() => painted(page)).toBe(1);
  await expect.poll(() => held.length).toBe(3);

  // The house is still theirs to work on.
  await page.locator(".doc-name").fill("Our house");
  await page.keyboard.press("Enter");
  await page.getByTestId("mode-exterior").click();
  await expect(page.getByTestId("three-pane")).toBeVisible();
  held.shift()!();
  await expect.poll(() => painted(page)).toBe(2);
  await expect(page.getByTestId("save-status")).toContainText("Saved on this device");

  await page.getByTestId("interior-job").click();
  const panel = page.locator(".interior-job .menu-panel");
  await expect(panel).toBeVisible();
  const box = (await panel.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await page.screenshot({ path: "test-results/design-inside-outside.png" });

  open = true;
  const sofar = asked;
  await page.reload();
  await expect(status).toContainText("Inside designed", { timeout: 15_000 });
  expect(asked).toBeGreaterThan(sofar);
  await page.getByTestId("interior-job").click();
  const rooms = page.getByTestId("interior-job-room");
  const done = await rooms.count();
  expect(await painted(page)).toBe(done);
  await page.screenshot({ path: "test-results/design-inside-done.png" });
  await expect(rooms.first()).toContainText("Deep green and snug.");

  await page.getByTestId("interior-job-put-back-all").click();
  await expect.poll(() => painted(page)).toBe(0);
  await page.getByTestId("interior-job-close").click();
  await expect(page.getByTestId("interior-job")).toHaveCount(0);
});
