import { expect, test } from "@playwright/test";
import { addOutside, createHouse, freshEditor, getDoc, openOutsideList } from "./support";

test("Exterior has its own undo and redo, and says what an extension hides", async ({ page }) => {
  await freshEditor(page);
  await createHouse(page, { width: "12", depth: "9" });
  await page.getByTestId("mode-exterior").click();
  await expect(page.getByTestId("three-view")).toBeVisible();
  const history = page.getByRole("toolbar", { name: "History" });
  await expect(history.getByTestId("redo")).toBeDisabled();
  const porches = async () => (await getDoc(page)).levels.flatMap((l) => Object.keys((l as unknown as { elements?: Record<string, unknown> }).elements ?? {})).length;

  await addOutside(page, "porch");
  await expect.poll(porches).toBe(1);
  await history.getByTestId("undo").click();
  await expect.poll(porches).toBe(0);
  await history.getByTestId("redo").click();
  await expect.poll(porches).toBe(1);

  // Asked for from the porch's own wall, the extension goes in front of the porch.
  await openOutsideList(page);
  await page.getByTestId("outside-element").click();
  await page.getByTestId("to-wall").click();
  await page.getByTestId("wall-add-extension").click();
  await expect(page.getByText("The extension hides a porch.")).toBeVisible();
  await expect(page.getByTestId("extension-hides")).toContainText("a porch");
});

test("a style from the panel builds its own parts, and the next style and Undo take them off", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("home-style-neoclassical").click();
  await expect(page.getByTestId("three-view")).toBeVisible();
  const parts = async () => (await getDoc(page)).levels.flatMap((l) => Object.values((l as unknown as { elements?: Record<string, { kind: string; style?: string }> }).elements ?? {})).map((e) => e.style ?? e.kind);
  await expect.poll(parts).toEqual(["portico"]);
  await page.getByRole("button", { name: "Style", exact: true }).click();
  await page.getByTestId("preset-japanese").click();
  await expect(page.getByTestId("preset-japanese")).toHaveAttribute("aria-checked", "true");
  await expect.poll(parts).toEqual(["veranda"]);
  await page.getByRole("toolbar", { name: "History" }).getByTestId("undo").click();
  await expect.poll(parts).toEqual(["portico"]);
  await expect(page.getByTestId("preset-neoclassical")).toHaveAttribute("aria-checked", "true");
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
