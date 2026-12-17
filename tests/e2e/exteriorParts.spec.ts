import { expect, test, type Page } from "@playwright/test";
import { createHouse, freshEditor, getDoc } from "./support";

type Part = { kind: string; wallId: string; offset: number };
const parts = async (page: Page) =>
  (await getDoc(page)).levels.flatMap((l) => Object.values((l as unknown as { elements?: Record<string, Part> }).elements ?? {}));

/**
 * A point over the canvas where a porch, chimney or dormer can be grabbed, found by where the pointer turns to a hand.
 * Each probe costs a software-rendered frame, so look outward from where a new porch sits rather than scanning from a corner.
 */
async function grabPoint(page: Page) {
  const canvas = page.locator("canvas.three-canvas");
  const box = (await canvas.boundingBox())!;
  const centre = { x: box.x + box.width * 0.5, y: box.y + box.height * 0.42 };
  const candidates: { x: number; y: number }[] = [];
  for (let y = box.y + box.height * 0.3; y < box.y + box.height * 0.85; y += 40)
    for (let x = box.x + box.width * 0.15; x < box.x + box.width * 0.85; x += 40) candidates.push({ x, y });
  candidates.sort((a, b) => Math.hypot(a.x - centre.x, a.y - centre.y) - Math.hypot(b.x - centre.x, b.y - centre.y));
  for (const point of candidates) {
    await page.mouse.move(point.x, point.y);
    if ((await canvas.evaluate((c: HTMLElement) => c.style.cursor)) === "grab") return point;
  }
  throw new Error("Nothing to grab in the 3D view.");
}

async function dragBetween(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 4; i++) await page.mouse.move(from.x + ((to.x - from.x) * i) / 4, from.y + ((to.y - from.y) * i) / 4);
  await page.mouse.up();
}

test("porches, chimneys and dormers are dragged onto and along the house in Exterior", async ({ page }) => {
  // The 3D view renders continuously in software on CI, a few seconds a frame, and every pointer event waits on one.
  test.slow();
  await freshEditor(page);
  await createHouse(page, { width: "12", depth: "9" });
  await page.getByTestId("mode-exterior").click();
  await expect(page.getByTestId("three-view")).toBeVisible();

  // Clicked in the bar, a porch goes on the front and is picked, ready to move.
  await page.getByTestId("add-outside-porch").click();
  await expect.poll(async () => (await parts(page)).map((p) => p.kind)).toEqual(["porch"]);
  await expect(page.getByTestId("outside-element")).toHaveAttribute("aria-current", "true");
  const before = (await parts(page))[0];

  // Dragged sideways, it slides along its wall: one undoable edit.
  const at = await grabPoint(page);
  await dragBetween(page, at, { x: at.x + 160, y: at.y });
  await expect.poll(async () => (await parts(page))[0].offset).toBeGreaterThan(before.offset + 0.5);
  expect((await parts(page))[0].wallId).toBe(before.wallId);
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await parts(page))[0].offset).toBe(before.offset);

  // Dragged out of the bar and let go over the roof, a chimney lands on the nearest wall.
  await page.getByTestId("exterior-view-aerial").click();
  await page.waitForTimeout(800);
  const canvas = (await page.locator("canvas.three-canvas").boundingBox())!;
  const chimney = (await page.getByTestId("add-outside-chimney").boundingBox())!;
  await dragBetween(page, { x: chimney.x + 30, y: chimney.y + 20 }, { x: canvas.x + canvas.width * 0.62, y: canvas.y + canvas.height * 0.45 });
  await expect.poll(async () => (await parts(page)).map((p) => p.kind).sort()).toEqual(["chimney", "porch"]);
  await expect(page.getByTestId("chat-focus")).toContainText("Chimney");

  // Delete takes the picked one away.
  await page.locator("canvas.three-canvas").focus();
  await page.keyboard.press("Delete");
  await expect.poll(async () => (await parts(page)).map((p) => p.kind)).toEqual(["porch"]);
});
