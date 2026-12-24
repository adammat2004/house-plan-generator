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

/** The handles that can't be grabbed: off the view, or with something over them. */
const outOfReach = (page: Page) =>
  page.evaluate(() =>
    ["bottomLeft", "bottomRight", "left", "right", "front", "back"].filter((grip) => {
      const at = window.__floorPlanEditor!.handleOnScreen(grip as "front");
      const top = at && document.elementFromPoint(at.x, at.y);
      return top?.getAttribute("data-testid") !== `extension-handle-${grip}`;
    }),
  );

test("every handle of a driveway, patio and garage can be reached in the view each lands in, and from above", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await freshEditor(page);
  await createHouse(page, { width: "12", depth: "9" });
  await page.getByTestId("mode-exterior").click();
  await expect(page.getByTestId("three-view")).toBeVisible();
  for (const kind of ["driveway", "patio", "garage"]) {
    await page.getByTestId(`add-outside-${kind}`).click();
    await expect(page.getByTestId("ground-settings")).toBeVisible();
    await expect.poll(() => outOfReach(page), { message: `${kind} as it lands` }).toEqual([]);
    await page.screenshot({ path: `test-results/visual/handles-${kind}.png` });
    // Nothing hides it either: its own middle can be grabbed.
    const landed = (await one(page, kind)).id;
    expect(await page.evaluate((g) => window.__floorPlanEditor!.partOnScreen(g), landed), kind).not.toBeNull();
    await page.getByTestId("exterior-view-aerial").click();
    await expect.poll(() => outOfReach(page), { message: `${kind} from above` }).toEqual([]);
    await page.screenshot({ path: `test-results/visual/handles-${kind}-aerial.png` });
    const id = (await one(page, kind)).id;
    // The middle of a patio is under the eaves from up here; its bar moves it.
    if (kind !== "patio") expect(await page.evaluate((g) => window.__floorPlanEditor!.partOnScreen(g), id), kind).not.toBeNull();
    await page.getByTestId("exterior-view-front").click();
  }
});

test("a patio, driveway and garage are added, moved, resized and removed in Exterior", async ({ page }) => {
  await freshEditor(page);
  await createHouse(page, { width: "12", depth: "9" });
  await page.getByTestId("mode-exterior").click();
  await expect(page.getByTestId("three-view")).toBeVisible();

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
});

test("a balcony is added upstairs with doors onto it, restyled and removed in Exterior", async ({ page }) => {
  // The furnished storey is slow to draw on GitHub's machines, which have no graphics card.
  test.setTimeout(240_000);
  await freshEditor(page);
  await createHouse(page, { width: "12", depth: "9" });
  await page.getByTestId("mode-exterior").click();
  await expect(page.getByTestId("three-view")).toBeVisible();

  // It needs an upstairs, and says so.
  await page.getByTestId("add-outside-balcony").click();
  await expect(page.getByTestId("add-outside")).toContainText("Add a storey first");
  await page.getByTestId("storey-add").click();
  await expect(page.getByTestId("storey-count")).toHaveText("2");

  // It comes with doors onto it, and both go in one undo.
  const upstairs = async () => (await getDoc(page)).levels[1] as unknown as { elements?: Record<string, Element>; openings: Record<string, { kind: string }> };
  const openings = (await upstairs()).openings;
  const added = async () => Object.entries((await upstairs()).openings).filter(([id]) => !openings[id]).map(([, o]) => o.kind);
  await page.getByTestId("add-outside-balcony").click();
  await expect.poll(async () => Object.values((await upstairs()).elements ?? {}).map((e) => e.kind)).toEqual(["balcony"]);
  expect(await added()).toEqual(["door"]);
  await page.getByTestId("element-balcony").getByText("Glass", { exact: true }).click();
  await expect.poll(async () => Object.values((await upstairs()).elements!)[0]).toMatchObject({ balustrade: "glass" });
  await page.keyboard.press("Control+z");
  // Removed, its doors go too, and the window they took the place of comes back.
  await page.getByTestId("delete-element").click();
  await expect.poll(async () => (await upstairs()).openings).toEqual(openings);
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  await expect.poll(async () => Object.keys((await upstairs()).elements ?? {}).length).toBe(0);
  expect((await upstairs()).openings).toEqual(openings);
});
