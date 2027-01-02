import { expect, test, type Page } from "@playwright/test";
import { addOutside, createHouse, freshEditor, getDoc, openOutsideList, showAddPanel } from "./support";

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

  // Left to the app, one goes on the house and is picked, with its sizes shown.
  await addOutside(page, "extension");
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
  await page.keyboard.press("ControlOrMeta+z");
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

test("an extension goes up a storey with a room off the floor above, and comes back down", async ({ page }) => {
  // Most of it is spent drawing 3D, which takes GitHub's machines close to two minutes.
  test.setTimeout(240_000);
  await freshEditor(page);
  await createHouse(page, { width: "12", depth: "9" });
  await page.getByTestId("mode-exterior").click();
  await expect(page.getByTestId("three-view")).toBeVisible();
  const upstairs = async () => Object.values(((await getDoc(page)).levels[1] as unknown as { extensions?: Record<string, Extension & { base?: string }> } | undefined)?.extensions ?? {});

  // No taller than the house.
  await addOutside(page, "extension");
  await expect(page.getByTestId("extension-storeys")).toHaveText("1");
  await expect(page.getByTestId("extension-storey-add")).toBeDisabled();
  const [{ id }] = await extensions(page);

  await showAddPanel(page);
  await page.getByTestId("storey-add").click();
  await expect.poll(async () => (await getDoc(page)).levels.length).toBe(2);
  await openOutsideList(page);
  await page.getByTestId("outside-extension").click();
  await page.getByTestId("extension-storey-add").click();
  await expect(page.getByTestId("extension-storeys")).toHaveText("2");
  await expect.poll(async () => (await upstairs()).map((x) => x.base)).toEqual([id]);

  // Both storeys widen as one, and one undo takes both back.
  const plan = await getDoc(page);
  await page.getByTestId("extension-depth").fill("5");
  await page.getByTestId("extension-depth").press("Enter");
  await expect.poll(async () => JSON.stringify((await getDoc(page)).levels[1].vertices)).not.toBe(JSON.stringify(plan.levels[1].vertices));
  // In a field, Control+Z is the field's own.
  await page.getByTestId("extension-depth").blur();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => JSON.stringify((await getDoc(page)).levels.map((l) => l.vertices))).toBe(JSON.stringify(plan.levels.map((l) => l.vertices)));

  await page.getByTestId("extension-storey-remove").click();
  await expect.poll(async () => (await upstairs()).length).toBe(0);
  expect((await extensions(page)).length).toBe(1);
});
