import { expect, test, type Page } from "@playwright/test";
import { addOutside, createHouse, freshEditor, getDoc } from "./support";

type Place = { turn?: number; garden?: string; left?: number; front?: number };
type Site = { place?: Place; plot?: { width?: number; depth?: number } } | undefined;
const site = (page: Page) => page.evaluate(() => (window.__floorPlanEditor!.getProject() as { site?: unknown }).site) as Promise<Site>;

async function drag(page: Page, id: string, by: { x: number; y: number }) {
  const box = (await page.getByTestId(id).boundingBox())!;
  const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 6; i++) await page.mouse.move(from.x + (by.x * i) / 6, from.y + (by.y * i) / 6);
  await page.mouse.up();
}

const shot = (page: Page, name: string) => page.waitForTimeout(700).then(() => page.screenshot({ path: `test-results/visual/plot-${name}.png` }));

/** A house with a garage, open on its plot; gives what's on the house, to compare with later. */
async function openPlot(page: Page) {
  await freshEditor(page);
  await createHouse(page, { width: "12", depth: "9" });
  await page.getByTestId("mode-exterior").click();
  await expect(page.getByTestId("three-view")).toBeVisible();
  await addOutside(page, "garage");
  await page.getByTestId("outside-back").click();
  const house = JSON.stringify((await getDoc(page)).levels);
  await page.getByTestId("outside-tab-plot").click();
  await expect(page.getByTestId("plot-map")).toBeVisible();
  return house;
}

// Two tests, not one: every step waits on a 3D frame, which is slow without a graphics card.
test("the house turns on its plot, one undo a turn, with nothing on the house changed", async ({ page }) => {
  const before = await openPlot(page);
  await shot(page, "open");

  await page.getByTestId("plot-turn-right").click();
  expect((await site(page))?.place?.turn).toBe(90);
  await expect(page.getByTestId("plot-street-right")).toHaveAttribute("aria-checked", "true");
  await shot(page, "quarter");
  // The slider is one step, however far it goes.
  await page.getByTestId("plot-turn").fill("30");
  await expect.poll(async () => (await site(page))?.place?.turn).toBe(30);
  await shot(page, "thirty");
  await page.getByTestId("undo").click();
  await expect(page.getByTestId("plot-turn-value")).toHaveText("90°");
  await page.getByTestId("undo").click();
  await expect(page.getByTestId("plot-turn-value")).toHaveText("0°");

  await drag(page, "plot-turn-handle", { x: -60, y: -60 });
  expect((await site(page))!.place!.turn!).toBeGreaterThan(20);
  await page.getByTestId("undo").click();
  await expect(page.getByTestId("plot-turn-value")).toHaveText("0°");

  // The plan's drawn with the street where the turn put it.
  await page.getByTestId("plot-turn").fill("30");
  expect(JSON.stringify((await getDoc(page)).levels)).toBe(before);
  await page.getByTestId("mode-plan").click();
  await expect(page.getByTestId("plan-canvas")).toBeVisible();
  await shot(page, "plan");
});

test("the street, garden and boundaries move, with nothing on the house changed", async ({ page }) => {
  const before = await openPlot(page);

  await page.getByTestId("plot-street-left").click();
  await expect(page.getByTestId("plot-street-left")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("plot-garden-back")).toHaveAttribute("aria-checked", "true");
  await shot(page, "street-left");
  await page.getByTestId("plot-street-front").click();
  await page.getByTestId("plot-garden-left").click();
  await expect(page.getByTestId("plot-garden-left")).toHaveAttribute("aria-checked", "true");
  await shot(page, "garden-left");

  await drag(page, "plot-edge-rear", { x: 0, y: -20 });
  const wider = (await site(page))!;
  expect(wider.plot!.depth!).toBeGreaterThan(18);
  await drag(page, "plot-house", { x: 12, y: 0 });
  const slid = (await site(page))!;
  expect(slid.plot).toEqual(wider.plot);
  expect(slid.place!.left!).toBeGreaterThan(wider.place!.left!);
  await page.getByTestId("plot-gap-front").fill("12");
  await page.getByTestId("plot-gap-front").press("Enter");
  expect((await site(page))!.place!.front).toBe(12);
  await shot(page, "boundaries");

  expect(JSON.stringify((await getDoc(page)).levels)).toBe(before);
});
