import { expect, test, type Page } from "@playwright/test";
import { roomConnections } from "@/domain/design/analysis";
import type { Level } from "@/domain/plan/types";
import { freshHome, getDoc, historySize, level, openRoomPicker } from "./support";

type Thing = { kind: "furniture" | "room"; id: string } | { kind: "walls" | "floor" };

const inside = (page: Page) =>
  page.evaluate(() => {
    const s = window.__floorPlanEditor!.getSession() as { selection: { kind: string; id: string } | null; view3d: { camera: string; interiorRoomId: string | null } };
    return { selection: s.selection, camera: s.view3d.camera, roomId: s.view3d.interiorRoomId };
  });
const find = (page: Page, thing: Thing) => page.evaluate((t) => window.__floorPlanEditor!.insideOnScreen(t), thing);

// A small window: without a graphics card, every frame costs by its size.
test.use({ viewport: { width: 1100, height: 700 } });

const shown = async (page: Page, thing: Thing) => {
  await expect.poll(() => find(page, thing)).not.toBeNull();
  return (await find(page, thing))!;
};

/** Stands the view a step back from a door, looking at it from the side `from` is on. */
async function faceDoor(page: Page, doorId: string, from: { x: number; y: number }) {
  const l = level(await getDoc(page));
  const door = l.openings[doorId];
  const [a, b] = [l.vertices[l.walls[door.wallId].startVertexId], l.vertices[l.walls[door.wallId].endVertexId]];
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const way = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
  const mid = { x: a.x + way.x * (door.offset + door.width / 2), y: a.y + way.y * (door.offset + door.width / 2) };
  const side = (from.x - mid.x) * -way.y + (from.y - mid.y) * way.x > 0 ? 1 : -1;
  const out = { x: -way.y * side, y: way.x * side };
  const eye = { x: mid.x + out.x, y: mid.y + out.y, z: 1.45 };
  await page.evaluate(({ eye, at }) => window.__floorPlanEditor!.lookFrom3d(eye, at), { eye, at: { x: eye.x - out.x * 0.02, y: eye.y - out.y * 0.02, z: 1.45 } });
}

test("steps inside a room from 3D, changes it there, and goes through a door to the next", async ({ page }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await freshHome(page);
  await page.getByTestId("start-rooms").click();
  await openRoomPicker(page);
  await page.getByTestId("generate-layouts").click();
  await expect(page.getByTestId("concept-board").locator(".layout-card:not(.is-loading)")).toHaveCount(5);
  await page.getByTestId("mode-interior").click();
  await page.getByTestId("view-3d").click();
  await page.evaluate(() => window.__floorPlanEditor!.furniture3d());

  // From over the house, the room under the pointer says what a click does, and a click does it.
  const view = (await page.getByTestId("three-view").boundingBox())!;
  const house = { x: view.x + view.width / 2, y: view.y + view.height / 2 };
  await expect(async () => {
    house.y += 12;
    await page.mouse.move(house.x, house.y, { steps: 2 });
    await expect(page.getByTestId("three-hint")).toContainText("Step inside", { timeout: 500 });
  }).toPass({ timeout: 20_000 });
  await page.mouse.click(house.x, house.y);
  await expect(page.getByTestId("room-dressing")).toBeVisible();
  expect((await inside(page)).camera).toBe("interior");

  // On to the living room by name.
  const living = Object.values(level(await getDoc(page)).rooms).find((r) => r.type === "living")!;
  await page.getByTestId("room-bar-rooms").click();
  await page.getByTestId("room-bar-room").filter({ hasText: living.name }).click();
  expect((await inside(page)).roomId).toBe(living.id);

  // Paint and style, from in the room.
  await page.getByTestId("paint-sage").click();
  await page.getByTestId("inside-style-coastal").click();
  expect(level(await getDoc(page)).rooms[living.id]).toMatchObject({ wallColour: "sage", interiorStyle: "coastal" });
  await page.evaluate(() => window.__floorPlanEditor!.furniture3d());

  // A new piece: taken from the panel, put down with a click, picked, and dragged as one change.
  await page.getByTestId("inside-tab-furniture").click();
  await page.getByTestId("add-furniture").click();
  await page.getByTestId("catalog-item-armchair").click();
  const before = Object.keys(level(await getDoc(page)).furniture);
  const floor = await shown(page, { kind: "floor" });
  await page.mouse.move(floor.x, floor.y, { steps: 3 });
  await page.mouse.click(floor.x, floor.y);
  await expect.poll(async () => Object.keys(level(await getDoc(page)).furniture).length).toBe(before.length + 1);
  const added = Object.keys(level(await getDoc(page)).furniture).find((id) => !before.includes(id))!;
  expect((await inside(page)).selection).toEqual({ kind: "furniture", id: added });
  await page.evaluate(() => window.__floorPlanEditor!.furniture3d());
  await page.waitForTimeout(300);
  const chair = level(await getDoc(page)).furniture[added];
  const past = (await historySize(page)).past;
  const grab = await shown(page, { kind: "furniture", id: added });
  await page.mouse.move(grab.x, grab.y);
  await page.mouse.down();
  await page.mouse.move(grab.x - 90, grab.y - 30, { steps: 6 });
  await page.mouse.up();
  expect(level(await getDoc(page)).furniture[added].position).not.toEqual(chair.position);
  expect((await historySize(page)).past).toBe(past + 1);

  // Escape lets go of the chair, and a door leads into the next room.
  await page.keyboard.press("Escape");
  expect((await inside(page)).selection).toEqual({ kind: "room", id: living.id });
  const l = level(await getDoc(page));
  const doorId = roomConnections(l as unknown as Level, living.id).find((c) => c.kind === "door" && c.target.kind === "room")!.openingId;
  const sofa = Object.values(l.furniture).find((f) => f.kind.startsWith("sofa"))!;
  await faceDoor(page, doorId, sofa.position);
  const door = await shown(page, { kind: "room", id: "*" });
  await page.mouse.move(door.x, door.y);
  await expect(page.getByTestId("three-hint")).toContainText("Go to");
  const next = (await page.getByTestId("three-hint").textContent())!.replace("Go to ", "");
  await page.mouse.click(door.x, door.y);
  await expect(page.getByTestId("room-dressing")).toContainText(next);

  // So does walking up to one.
  await page.getByTestId("room-bar-rooms").click();
  await page.getByTestId("room-bar-room").filter({ hasText: living.name }).click();
  await page.waitForTimeout(300);
  await faceDoor(page, doorId, sofa.position);
  await page.keyboard.down("w");
  await expect(page.getByTestId("room-dressing")).toContainText(next);
  await page.keyboard.up("w");

  // And out again.
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("interior-panel")).toBeVisible();
  expect(await inside(page)).toEqual({ selection: null, camera: "orbit", roomId: null });
  expect(errors).toEqual([]);
});

test("goes into a room from the plan with a double click", async ({ page }) => {
  await freshHome(page);
  await page.getByTestId("start-rooms").click();
  await openRoomPicker(page);
  await page.getByTestId("generate-layouts").click();
  await expect(page.getByTestId("concept-board").locator(".layout-card:not(.is-loading)")).toHaveCount(5);
  await page.getByTestId("mode-interior").click();
  await page.waitForTimeout(300);
  const hall = Object.values(level(await getDoc(page)).rooms).find((r) => r.type === "hall")!;
  const c = (await page.evaluate((id) => window.__floorPlanEditor!.roomCentre(id), hall.id))!;
  const box = (await page.getByTestId("plan-canvas").boundingBox())!;
  await page.mouse.dblclick(box.x + c.x, box.y + c.y);
  await expect(page.getByTestId("room-dressing")).toContainText(hall.name);
  // W is for walking here, not for the Walls tool.
  await page.keyboard.press("w");
  expect((await inside(page)).roomId).toBe(hall.id);
});
