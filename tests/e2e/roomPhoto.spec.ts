import { expect, test, type Page } from "@playwright/test";
import { freshHome, getDoc, historySize, level, openRoomPicker, selectRoomFromList } from "./support";

/** Building a room from a photo, with the assistant's route mocked: it answers with the plan and the room painted and its first sofa coloured. */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==", "base64");
const FILE = { name: "room.png", mimeType: "image/png", buffer: PNG };

interface Sent {
  text: string;
  photo?: { mediaType: string };
  selectedRoomId?: string | null;
  context?: { tab: string };
}

async function mockAssistant(page: Page): Promise<Sent[]> {
  const sent: Sent[] = [];
  await page.route("**/api/design/agent", (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: { available: true } });
    const body = route.request().postDataJSON();
    sent.push(body);
    const { document } = body;
    const rooms = document.levels[0].rooms;
    const id = body.selectedRoomId ?? Object.keys(rooms).find((r) => rooms[r].type === "living") ?? Object.keys(rooms)[0];
    Object.assign(rooms[id], { wallColour: "forest", floorMaterial: "boards", floorTone: "dark" });
    const summary = `Built the photo's room in ${rooms[id].name}.`;
    const result = { reply: "I've built that room.", document, changes: [{ tool: "build_room_from_photo", summary, roomIds: [id] }], failures: [], unsupported: [] };
    return route.fulfill({ contentType: "application/x-ndjson", body: `${JSON.stringify({ type: "result", result })}\n` });
  });
  return sent;
}

async function openInterior(page: Page) {
  await freshHome(page);
  await page.getByTestId("start-rooms").click();
  await openRoomPicker(page);
  await page.getByTestId("generate-layouts").click();
  await expect(page.getByTestId("concept-board").locator(".layout-card:not(.is-loading)")).toHaveCount(5);
  await page.getByTestId(/^open-concept-/).click();
  await expect(page.getByTestId("step-refine")).toHaveAttribute("aria-current", "step");
  await page.getByTestId("mode-interior").click();
}

test("a photo builds the picked room, as one change that can be edited and undone", async ({ page }) => {
  const sent = await mockAssistant(page);
  await openInterior(page);
  await expect(page.getByTestId("interior-panel").getByTestId("room-photo")).toBeEnabled();
  const rooms = Object.entries(level(await getDoc(page)).rooms) as [string, { name: string; type: string }][];
  const [id, room] = rooms.find(([, r]) => r.type === "living" || r.type.startsWith("kitchen"))!;
  await selectRoomFromList(page, room.name);
  const before = await historySize(page);
  await page.getByTestId("inspector").getByTestId("room-photo-input").setInputFiles(FILE);
  await expect(page.getByTestId("assistant-photo")).toBeVisible();
  await expect(page.getByTestId("assistant-turn")).toContainText("I've built that room.");
  expect(sent[0]).toMatchObject({ text: `Build the room in this photo in the ${room.name}.`, photo: { mediaType: "image/jpeg" }, selectedRoomId: id });
  expect((await historySize(page)).past).toBe(before.past + 1);
  const read = async () => level(await getDoc(page)).rooms[id] as { wallColour?: string; floorTone?: string };
  expect(await read()).toMatchObject({ wallColour: "forest", floorTone: "dark" });

  // The room opens in 3D from the inside, where its colours show.
  await expect.poll(() => page.evaluate(() => (window as unknown as { __floorPlanEditor: { getSession: () => { show3d: boolean; view3d: { camera: string } } } }).__floorPlanEditor.getSession())).toMatchObject({ show3d: true, view3d: { camera: "interior" } });

  // What came from the photo is changed like anything else.
  await page.getByTestId("room-dressing").getByTestId("floor-tone-pale").click();
  expect((await read()).floorTone).toBe("pale");
  await page.getByTestId("undo").click();
  await page.getByTestId("undo").click();
  expect((await read()).wallColour).toBeUndefined();
});

test("the chat takes a photo, with or without words, and furniture takes a colour", async ({ page }) => {
  const sent = await mockAssistant(page);
  await openInterior(page);
  await page.getByTestId("chat-photo-input").setInputFiles(FILE);
  await expect(page.getByTestId("chat-photo")).toBeVisible();
  await page.getByTestId("assistant-send").click();
  await expect(page.getByTestId("assistant-turn")).toContainText("I've built that room.");
  expect(sent[0]).toMatchObject({ text: "Build the room in this photo in my house.", photo: { mediaType: "image/jpeg" } });
  await expect(page.getByTestId("chat-photo")).toHaveCount(0);

  await page.getByTestId("chat-photo-input").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
  await expect(page.locator(".chat-footer [role=alert]")).toContainText("isn't a photo");

  // Its colours can also be picked by hand, back on the plan.
  await page.keyboard.press("Shift+3");
  const rooms = Object.values(level(await getDoc(page)).rooms) as { name: string; type: string }[];
  await selectRoomFromList(page, rooms.find((r) => r.type.startsWith("kitchen"))!.name);
  const inspector = page.getByTestId("inspector");
  await inspector.getByTestId("room-tab-furniture").click();
  await inspector.getByTestId("room-furniture").getByRole("button", { name: /Kitchen run|Kitchen units/i }).first().click();
  await inspector.getByTestId("furniture-colour-navy").click();
  await inspector.getByTestId("furniture-worktop-marble").click();
  const furniture = Object.values(level(await getDoc(page)).furniture) as { kind: string; colour?: string; top?: string }[];
  expect(furniture.find((f) => f.kind === "kitchen_run")).toMatchObject({ colour: "navy", top: "marble" });

  await page.keyboard.press("Escape");
  await page.keyboard.press("Shift+2");
  await page.waitForTimeout(3000);
  await page.screenshot({ path: "test-results/room-photo/built-room.png" });
});
