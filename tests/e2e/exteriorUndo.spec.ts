import { expect, test } from "@playwright/test";
import { createHouse, freshEditor, getDoc } from "./support";

test("Exterior has its own undo and redo, and says what an extension hides", async ({ page }) => {
  await freshEditor(page);
  await createHouse(page, { width: "12", depth: "9" });
  await page.getByTestId("mode-exterior").click();
  await expect(page.getByTestId("three-view")).toBeVisible();
  const history = page.locator(".add-outside-history");
  await expect(history.getByTestId("redo")).toBeDisabled();
  const porches = async () => (await getDoc(page)).levels.flatMap((l) => Object.keys((l as unknown as { elements?: Record<string, unknown> }).elements ?? {})).length;

  await page.getByTestId("add-outside-porch").click();
  await expect.poll(porches).toBe(1);
  await history.getByTestId("undo").click();
  await expect.poll(porches).toBe(0);
  await history.getByTestId("redo").click();
  await expect.poll(porches).toBe(1);

  // The front wall is still picked, so the extension goes in front of the porch.
  await page.getByTestId("outside-element").click();
  await page.getByTestId("add-outside-extension").click();
  await expect(page.getByText("The extension hides a porch.")).toBeVisible();
  await expect(page.getByTestId("extension-hides")).toContainText("a porch");
});

test("a description the AI can't read still sets the rooms, names the house, and the chat says so", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("home-brief").fill("A four-bed two-storey stone farmhouse");
  await page.getByTestId("home-design-it").click();
  await expect(page).toHaveURL(/\/editor\?project=/);
  await expect(page).toHaveTitle(/^4-bed stone farmhouse/);
  await expect(page.getByTestId("chat-opening")).toContainText("4 bedrooms and two storeys");
  expect((await getDoc(page)).levels).toHaveLength(2);
});
