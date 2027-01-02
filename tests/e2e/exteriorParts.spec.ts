import { expect, test, type Page } from "@playwright/test";
import { addOutside, createHouse, freshEditor, getDoc, outsideTile, showAddPanel } from "./support";

type Part = { id: string; kind: string; wallId: string; offset: number };
const parts = async (page: Page) =>
  (await getDoc(page)).levels.flatMap((l) => Object.values((l as unknown as { elements?: Record<string, Part> }).elements ?? {}));

/** A point on the page where the 3D view shows this porch, chimney or dormer, once it's drawn. */
async function grabPoint(page: Page, id: string) {
  await expect.poll(() => page.evaluate((e) => window.__floorPlanEditor!.partOnScreen(e), id)).not.toBeNull();
  const at = (await page.evaluate((e) => window.__floorPlanEditor!.partOnScreen(e), id))!;
  // The pointer turns to a hand over it.
  await page.mouse.move(at.x, at.y);
  await expect.poll(() => page.locator("canvas.three-canvas").evaluate((c: HTMLElement) => c.style.cursor)).toBe("grab");
  return at;
}

async function dragBetween(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 16; i++) await page.mouse.move(from.x + ((to.x - from.x) * i) / 16, from.y + ((to.y - from.y) * i) / 16);
  await page.mouse.up();
}

test("porches, chimneys and dormers are dragged onto and along the house in Exterior", async ({ page }) => {
  await freshEditor(page);
  await createHouse(page, { width: "12", depth: "9" });
  await page.getByTestId("mode-exterior").click();
  await expect(page.getByTestId("three-view")).toBeVisible();

  // Left to the app, a porch goes on the front and is picked, ready to move.
  await addOutside(page, "porch");
  await expect.poll(async () => (await parts(page)).map((p) => p.kind)).toEqual(["porch"]);
  await expect(page.getByTestId("element-porch")).toBeVisible();
  const before = (await parts(page))[0];

  // Dragged sideways, it slides along its wall: one undoable edit.
  const at = await grabPoint(page, before.id);
  await dragBetween(page, at, { x: at.x + 160, y: at.y });
  await expect.poll(async () => (await parts(page))[0].offset).toBeGreaterThan(before.offset + 0.5);
  expect((await parts(page))[0].wallId).toBe(before.wallId);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await parts(page))[0].offset).toBe(before.offset);

  // Dragged out of the panel and let go over the roof, a chimney lands on the nearest wall.
  await page.getByTestId("exterior-view-aerial").click();
  await showAddPanel(page);
  await page.waitForTimeout(800);
  const canvas = (await page.locator("canvas.three-canvas").boundingBox())!;
  const chimney = (await (await outsideTile(page, "chimney")).boundingBox())!;
  await dragBetween(page, { x: chimney.x + 30, y: chimney.y + 20 }, { x: canvas.x + canvas.width * 0.62, y: canvas.y + canvas.height * 0.45 });
  await expect.poll(async () => (await parts(page)).map((p) => p.kind).sort()).toEqual(["chimney", "porch"]);
  await expect(page.getByTestId("chat-focus")).toContainText("Chimney");

  // Delete takes the picked one away.
  await page.locator("canvas.three-canvas").focus();
  await page.keyboard.press("Delete");
  await expect.poll(async () => (await parts(page)).map((p) => p.kind)).toEqual(["porch"]);
});

type OpeningShape = { id: string; kind: string; wallId: string; offset: number; width: number; height: number; sillHeight?: number };
const openings = async (page: Page, floor = 0) => Object.values((await getDoc(page)).levels[floor].openings as unknown as Record<string, OpeningShape>);

/** Where along a first-floor wall a stretch this long starts, clear of its openings, the corners and the inner walls that meet it. */
async function clearStretch(page: Page, wallId: string, length: number) {
  const floor = (await getDoc(page)).levels[1];
  const wall = floor.walls[wallId];
  const from = floor.vertices[wall.startVertexId];
  const to = floor.vertices[wall.endVertexId];
  const long = Math.hypot(to.x - from.x, to.y - from.y);
  const along = (p: { x: number; y: number }) => ((p.x - from.x) * (to.x - from.x) + (p.y - from.y) * (to.y - from.y)) / long;
  const off = (p: { x: number; y: number }) => Math.abs((p.x - from.x) * (to.y - from.y) - (p.y - from.y) * (to.x - from.x)) / long;
  const taken = [
    ...Object.values(floor.vertices).filter((v) => off(v) < 0.3).map((v) => [along(v) - 0.2, along(v) + 0.2]),
    ...Object.values(floor.openings).filter((o) => o.wallId === wallId).map((o) => [o.offset, o.offset + o.width]),
  ];
  for (let s = 0.2; s + length <= long - 0.2; s += 0.1) if (taken.every(([lo, hi]) => hi <= s || lo >= s + length)) return s;
  throw new Error("No clear stretch on that wall");
}

test("doors, windows and a storey go on from outside, and the storey comes off again", async ({ page }) => {
  // The furnished storey is slow to draw without a graphics card: over two minutes in all on GitHub's slower machines.
  test.setTimeout(240_000);
  await freshEditor(page);
  await createHouse(page, { width: "12", depth: "9" });
  await page.getByTestId("mode-exterior").click();
  await expect(page.getByTestId("three-view")).toBeVisible();

  // Clicked, a door and a window go on the front wall.
  await addOutside(page, "door");
  await addOutside(page, "window");
  await expect.poll(async () => (await openings(page)).map((o) => o.kind).sort()).toEqual(["door", "window"]);
  await expect(page.getByTestId("opening-settings")).toBeVisible();

  // A window is dragged along its wall and up: one undoable move.
  const window0 = (await openings(page)).find((o) => o.kind === "window")!;
  const at = (await page.evaluate(([id, s, z]) => window.__floorPlanEditor!.wallPointOnScreen(id as string, s as number, z as number), [window0.wallId, window0.offset + 0.6, (window0.sillHeight ?? 0) + 0.6]))!;
  await page.mouse.move(at.x, at.y);
  await expect.poll(() => page.locator("canvas.three-canvas").evaluate((c: HTMLElement) => c.style.cursor)).toBe("grab");
  await dragBetween(page, at, { x: at.x + 120, y: at.y - 20 });
  await expect.poll(async () => (await openings(page)).find((o) => o.id === window0.id)!.offset).toBeGreaterThan(window0.offset + 0.5);

  // A storey goes on top with its rooms, and windows over the window and the door below.
  await showAddPanel(page);
  await expect(page.getByTestId("storey-count")).toHaveText("1");
  await page.getByTestId("storey-add").click();
  await expect(page.getByTestId("storey-count")).toHaveText("2");
  const outside = async () => {
    const floor = (await getDoc(page)).levels[1];
    return (await openings(page, 1)).filter((o) => floor.envelope.wallIds.includes(o.wallId));
  };
  await expect.poll(async () => new Set((await outside()).map((o) => o.kind))).toEqual(new Set(["window"]));
  expect((await outside()).length).toBeGreaterThanOrEqual(2);

  await page.getByTestId("storey-remove").click();
  await expect(page.getByTestId("storey-count")).toHaveText("1");
});

test("a box drawn on an upstairs wall becomes a window", async ({ page }) => {
  // Apart from the storey test above: together they ran past the limit on GitHub's slower machines.
  test.setTimeout(240_000);
  await freshEditor(page);
  await createHouse(page, { width: "12", depth: "9" });
  await page.getByTestId("mode-exterior").click();
  await expect(page.getByTestId("three-view")).toBeVisible();
  // The window says which wall is the front.
  await addOutside(page, "window");
  await expect.poll(async () => (await openings(page)).length).toBe(1);
  const window0 = (await openings(page))[0];
  await showAddPanel(page);
  await page.getByTestId("storey-add").click();
  await expect(page.getByTestId("storey-count")).toHaveText("2");

  // Drawn on the first floor's front wall, a box becomes a window of that size.
  await page.getByTestId("draw-on-house").click();
  // It goes in a stretch clear of the windows and of the inner walls that meet this wall.
  const before = await openings(page, 1);
  const wallId = (await getDoc(page)).levels[1].envelope.wallIds[(await getDoc(page)).levels[0].envelope.wallIds.indexOf(window0.wallId)];
  const start = await clearStretch(page, wallId, 1.4);
  const a = (await page.evaluate(([id, s]) => window.__floorPlanEditor!.wallPointOnScreen(id as string, s as number, 1.9), [wallId, start + 0.2]))!;
  const b = (await page.evaluate(([id, s]) => window.__floorPlanEditor!.wallPointOnScreen(id as string, s as number, 0.6), [wallId, start + 1.2]))!;
  await dragBetween(page, a, b);
  await expect(page.getByTestId("sketch-menu")).toBeVisible();
  await page.getByTestId("sketch-window").click();
  await expect(page.getByTestId("sketch-menu")).toHaveCount(0);
  await expect.poll(async () => (await openings(page, 1)).length).toBe(before.length + 1);
  const drawn = (await openings(page, 1)).find((o) => !before.some((b) => b.id === o.id))!;
  expect(drawn.wallId).toBe(wallId);
  expect(drawn.width).toBeCloseTo(1, 1);
  expect(drawn.sillHeight).toBeCloseTo(0.6, 1);
  expect(drawn.height).toBeCloseTo(1.3, 1);
});

test("a balcony is placed by clicking a lit-up wall, and a house with no upstairs is offered one", async ({ page }) => {
  // The furnished storey is slow to draw on GitHub's machines, which have no graphics card.
  test.setTimeout(240_000);
  await freshEditor(page);
  await createHouse(page, { width: "12", depth: "9" });
  await page.getByTestId("mode-exterior").click();
  await expect(page.getByTestId("three-view")).toBeVisible();

  // With one storey there's nowhere for it: it says so, and one click adds the storey and carries on.
  await (await outsideTile(page, "balcony")).click();
  await expect(page.getByTestId("placing-note")).toContainText("one storey");
  await page.getByTestId("placing-fix").click();
  await expect(page.getByTestId("storey-count")).toHaveText("2");
  await expect(page.getByTestId("placing-note")).toContainText("Click the glowing wall");
  await expect(page.getByTestId("add-outside-balcony")).toHaveAttribute("aria-pressed", "true");

  // Escape puts it back.
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("placing-note")).toHaveCount(0);
  expect(await parts(page)).toEqual([]);

  // Clicked on the front wall upstairs, it goes there and nowhere else, and its settings show on their own.
  await page.getByTestId("exterior-view-front").click();
  await (await outsideTile(page, "balcony")).click();
  const doc = await getDoc(page);
  const upstairs = doc.levels[1];
  const front = upstairs.envelope.wallIds.find((id) => upstairs.vertices[upstairs.walls[id].startVertexId].y < 1 && upstairs.vertices[upstairs.walls[id].endVertexId].y < 1)!;
  await page.waitForTimeout(800);
  const at = (await page.evaluate((id) => window.__floorPlanEditor!.wallPointOnScreen(id, 3, 1.2), front))!;
  await page.mouse.move(at.x, at.y);
  await page.mouse.click(at.x, at.y);
  await expect.poll(async () => (await parts(page)).map((p) => [p.kind, p.wallId])).toEqual([["balcony", front]]);
  await expect(page.getByTestId("element-balcony")).toBeVisible();
  await expect(page.getByTestId("exterior-panel")).toContainText("Balcony");

  // Another like it is one click away; calling it off leaves the house clear but for the bar.
  await page.getByTestId("add-another").click();
  await expect(page.getByTestId("placing-note")).toContainText("balcony");
  await page.getByTestId("placing-cancel").click();
  await expect(page.getByTestId("add-outside")).toBeVisible();
});
