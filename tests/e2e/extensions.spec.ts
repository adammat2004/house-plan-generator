import { expect, test, type Page } from "@playwright/test";
import { createHouse, freshEditor, getDoc } from "./support";

type Extension = { id: string; roof: { form: string } };
const extensions = async (page: Page) => Object.values(((await getDoc(page)).levels[0] as unknown as { extensions?: Record<string, Extension> }).extensions ?? {});
const size = (page: Page, part: "width" | "depth" | "height") => page.getByTestId(`extension-size-${part}`);

async function pull(page: Page, from: { x: number; y: number }, by: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(from.x + (by.x * i) / 10, from.y + (by.y * i) / 10);
}

const handle = async (page: Page, grip: "right" | "topRight") => {
  await expect.poll(() => page.evaluate((g) => window.__floorPlanEditor!.handleOnScreen(g), grip)).not.toBeNull();
  return (await page.evaluate((g) => window.__floorPlanEditor!.handleOnScreen(g), grip))!;
};

test("an extension is added, resized by its handles, given its own roof, copied and removed", async ({ page }) => {
  await freshEditor(page);
  await createHouse(page, { width: "12", depth: "9" });
  await page.getByTestId("mode-exterior").click();
  await expect(page.getByTestId("three-view")).toBeVisible();

  // Clicked in the bar, one goes on the house and is picked, with its sizes shown.
  await page.getByTestId("add-outside-extension").click();
  await expect.poll(async () => (await extensions(page)).length).toBe(1);
  await expect(page.getByTestId("extension-settings")).toBeVisible();
  await expect(size(page, "width")).toBeVisible();
  const before = await size(page, "width").textContent();
  const plan = await getDoc(page);

  // Pulled by a corner, the size follows while it's held, and letting go is one step to undo.
  await page.waitForTimeout(800);
  await pull(page, await handle(page, "topRight"), { x: 60, y: -20 });
  await expect(size(page, "width")).not.toHaveText(before!);
  const pulled = await size(page, "width").textContent();
  await page.mouse.up();
  await expect(size(page, "width")).toHaveText(pulled!);
  await expect.poll(async () => JSON.stringify((await getDoc(page)).levels[0].vertices)).not.toBe(JSON.stringify(plan.levels[0].vertices));
  await page.keyboard.press("Control+z");
  await expect(size(page, "width")).toHaveText(before!);
  expect((await getDoc(page)).levels[0].vertices).toEqual(plan.levels[0].vertices);

  // Escape gives up a pull.
  await pull(page, await handle(page, "topRight"), { x: 60, y: -20 });
  await expect(size(page, "width")).not.toHaveText(before!);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(size(page, "width")).toHaveText(before!);

  // Its roof is its own.
  await page.getByTestId("section-roof-lean_to").click();
  await expect.poll(async () => (await extensions(page))[0].roof.form).toBe("lean_to");

  await page.getByTestId("extension-copy").click();
  await expect.poll(async () => (await extensions(page)).length).toBe(2);
  await page.getByTestId("extension-remove").click();
  await expect.poll(async () => (await extensions(page)).length).toBe(1);
});
