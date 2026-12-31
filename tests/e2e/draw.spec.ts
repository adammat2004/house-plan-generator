import { expect, test, type Page } from "@playwright/test";
import { createHouse, freshHome, getDoc, getProject, level } from "./support";

/** Clicks the drawing page's paper at fractions of its size. */
async function corners(page: Page, points: Array<[number, number]>) {
  const box = (await page.getByTestId("draw-canvas").boundingBox())!;
  for (const [x, y] of points) {
    await page.mouse.move(box.x + box.width * x, box.y + box.height * y);
    await page.mouse.click(box.x + box.width * x, box.y + box.height * y);
  }
}

/** Walls that run neither straight across nor straight up. */
const angledWalls = (lvl: ReturnType<typeof level>) =>
  lvl.envelope.wallIds.filter((id) => {
    const a = lvl.vertices[lvl.walls[id].startVertexId];
    const b = lvl.vertices[lvl.walls[id].endVertexId];
    return Math.abs(a.x - b.x) > 0.01 && Math.abs(a.y - b.y) > 0.01;
  });

test("draws a house of any shape, counts its rooms and opens it filled in", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));
  await freshHome(page);
  await page.getByTestId("start-draw").click();
  await expect(page.getByTestId("draw-page")).toBeVisible();

  // Five corners with a slanting wall, then the first one again to close it.
  const shape: Array<[number, number]> = [[0.25, 0.75], [0.7, 0.75], [0.78, 0.45], [0.55, 0.2], [0.25, 0.2]];
  await corners(page, [...shape, shape[0]]);
  await expect(page.getByTestId("draw-plan")).toBeVisible({ timeout: 20_000 });

  await page.getByTestId("draw-pick-office").getByRole("button", { name: /^Add/ }).click();
  await expect(page.getByTestId("draw-plan")).toContainText("Office", { timeout: 20_000 });

  await page.getByTestId("draw-build").click();
  await expect(page.getByTestId("concept-board").locator(".layout-card").first()).toBeVisible({ timeout: 30_000 });
  // The first plan is the bare outline the layouts were made from.
  const project = await getProject(page);
  expect(project.plans.length).toBeGreaterThan(1);
  for (const plan of project.plans.slice(1)) {
    const lvl = level(plan.document);
    expect(lvl.envelope.wallIds).toHaveLength(5);
    expect(angledWalls(lvl).length).toBeGreaterThanOrEqual(2);
    const types = Object.values(lvl.rooms).map((r) => r.type);
    for (const type of [/kitchen/, /bathroom/, /office/]) expect(types.join(" ")).toMatch(type);
  }
  expect(errors).toEqual([]);
});

test("starts from a ready shape, reshapes it and fills in two floors", async ({ page }) => {
  await freshHome(page);
  await page.getByTestId("start-draw").click();
  await page.getByTestId("draw-shape-L").click();
  await expect(page.getByTestId("draw-plan")).toBeVisible({ timeout: 20_000 });
  const before = await page.getByTestId("draw-size").textContent();
  // Drag a corner, then take it back.
  const corner = (await page.getByTestId("draw-corner-1").boundingBox())!;
  await page.mouse.move(corner.x + corner.width / 2, corner.y + corner.height / 2);
  await page.mouse.down();
  await page.mouse.move(corner.x + 60, corner.y + 20, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByTestId("draw-size")).not.toHaveText(before!);
  await page.getByTestId("draw-undo").click();
  await expect(page.getByTestId("draw-size")).toHaveText(before!);

  await page.getByTestId("draw-storeys-2").click();
  await page.getByTestId("draw-build").click();
  await expect(page.getByTestId("concept-board").locator(".layout-card").first()).toBeVisible({ timeout: 40_000 });
  const { plans } = await getProject(page);
  expect(plans.length).toBeGreaterThan(1);
  for (const plan of plans.slice(1)) {
    expect(plan.document.levels).toHaveLength(2);
    for (const lvl of plan.document.levels) expect(Object.keys(lvl.rooms).length).toBeGreaterThan(1);
  }
});

test("fills an empty house with rooms from its card in the editor", async ({ page }) => {
  await freshHome(page);
  await page.getByTestId("start-dimensions").click();
  await createHouse(page, { width: "11", depth: "10" });
  await page.keyboard.press("o");
  const box = (await page.getByTestId("plan-canvas").boundingBox())!;
  const shape: Array<[number, number]> = [[0.35, 0.7], [0.6, 0.7], [0.68, 0.45], [0.35, 0.3]];
  for (const [x, y] of shape) await page.mouse.click(box.x + box.width * x, box.y + box.height * y);
  await page.keyboard.press("Enter");
  expect(angledWalls(level(await getDoc(page))).length).toBeGreaterThanOrEqual(2);
  await page.getByTestId("fill-house").click();
  await expect.poll(async () => Object.keys(level(await getDoc(page)).rooms).length, { timeout: 30_000 }).toBeGreaterThan(3);
  // The outline is the one drawn.
  expect(level(await getDoc(page)).envelope.wallIds).toHaveLength(4);
});
