import { expect, test, type Page } from "@playwright/test";
import { createHouse, freshEditor, getDoc } from "./support";

type Ground = { id: string; kind: string; position: { x: number; y: number }; width: number; depth: number };
type Element = { id: string; kind: string; offset: number };
const grounds = async (page: Page) => Object.values(((await getDoc(page)).levels[0] as unknown as { grounds?: Record<string, Ground> }).grounds ?? {});
const one = async (page: Page, kind: string) => (await grounds(page)).find((g) => g.kind === kind)!;
const kinds = async (page: Page) => (await grounds(page)).map((g) => g.kind).sort();

async function pull(page: Page, from: { x: number; y: number }, by: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(from.x + (by.x * i) / 10, from.y + (by.y * i) / 10);
  await page.mouse.up();
}

test("a patio, driveway, garage and balcony are added, moved, resized and removed in Exterior", async ({ page }) => {
  await freshEditor(page);
  await createHouse(page, { width: "12", depth: "9" });
  await page.getByTestId("mode-exterior").click();
  await expect(page.getByTestId("three-view")).toBeVisible();

  // A balcony needs an upstairs, and says so.
  await page.getByTestId("add-outside-balcony").click();
  await expect(page.getByTestId("add-outside")).toContainText("Add a storey first");
  await page.getByTestId("storey-add").click();
  await expect(page.getByTestId("storey-count")).toHaveText("2");

  // Clicked in the bar, each goes where one usually does and is picked.
  await page.getByTestId("add-outside-garage").click();
  await expect(page.getByTestId("ground-settings")).toContainText("Garage");
  await page.getByTestId("garage-cars-two").click();
  await expect.poll(async () => (await one(page, "garage")).width).toBe(6);
  await page.getByTestId("add-outside-driveway").click();
  await page.getByTestId("add-outside-patio").click();
  await expect.poll(() => kinds(page)).toEqual(["driveway", "garage", "patio"]);
  await expect(page.getByTestId("chat-focus")).toContainText("Patio behind the house");

  // Its front handle pulled away from the house makes it deeper, its back edge staying put: one step to undo.
  const before = await one(page, "patio");
  await page.waitForTimeout(800);
  await expect.poll(() => page.evaluate(() => window.__floorPlanEditor!.handleOnScreen("front"))).not.toBeNull();
  await pull(page, (await page.evaluate(() => window.__floorPlanEditor!.handleOnScreen("front")))!, { x: 15, y: 40 });
  await expect.poll(async () => (await one(page, "patio")).depth).toBeGreaterThan(before.depth + 0.3);
  const after = await one(page, "patio");
  expect(after.position.y - after.depth / 2).toBeCloseTo(before.position.y - before.depth / 2, 2);
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await one(page, "patio")).depth).toBe(before.depth);

  // Its own body drags it about the garden.
  await expect.poll(() => page.evaluate((id) => window.__floorPlanEditor!.partOnScreen(id), before.id)).not.toBeNull();
  await pull(page, (await page.evaluate((id) => window.__floorPlanEditor!.partOnScreen(id), before.id))!, { x: 70, y: 10 });
  await expect.poll(async () => (await one(page, "patio")).position).not.toEqual(before.position);
  expect(await one(page, "patio")).toMatchObject({ width: before.width, depth: before.depth });

  // The bin on its bar takes it away, and the garden isn't given another.
  await page.getByTestId("extension-remove").click();
  await expect.poll(() => kinds(page)).toEqual(["driveway", "garage"]);
  await expect(page.getByTestId("outside-terrace")).toHaveCount(0);

  // Upstairs, a balcony comes with doors onto it, and both go in one undo.
  await page.getByTestId("add-outside-balcony").click();
  const upstairs = async () => (await getDoc(page)).levels[1] as unknown as { elements?: Record<string, Element>; openings: Record<string, { kind: string }> };
  await expect.poll(async () => Object.values((await upstairs()).elements ?? {}).map((e) => e.kind)).toEqual(["balcony"]);
  expect(Object.values((await upstairs()).openings).map((o) => o.kind)).toEqual(["door"]);
  await page.getByTestId("element-balcony").getByText("Glass", { exact: true }).click();
  await expect.poll(async () => Object.values((await upstairs()).elements!)[0]).toMatchObject({ balustrade: "glass" });
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  await expect.poll(async () => Object.keys((await upstairs()).elements ?? {}).length).toBe(0);
  expect(Object.values((await upstairs()).openings)).toEqual([]);
});
