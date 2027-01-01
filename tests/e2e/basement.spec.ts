import { expect, test, type Page } from "@playwright/test";
import { createHouse, freshEditor, getDoc, type DocShape } from "./support";

type Plan = DocShape & { basement?: DocShape["levels"][number] & { id: string } };
const plan = async (page: Page) => (await getDoc(page)) as Plan;

test("digs a basement with a pool in it, shows it by itself in 3D, and stands you beside the pool", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await freshEditor(page);
  await createHouse(page, { width: "14", depth: "11" });

  await page.getByTestId("add-basement").click();
  for (const room of ["cinema", "gym"]) {
    const chip = page.getByTestId(`basement-${room}`);
    if ((await chip.getAttribute("aria-pressed")) === "true") await chip.click();
  }
  await expect(page.getByTestId("basement-pool")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("basement-add").click();

  const { basement, levels } = await plan(page);
  expect(levels).toHaveLength(1);
  expect(Object.values(basement!.furniture).map((f) => f.kind)).toContain("swimming_pool");
  await expect(page.getByTestId(`floor-${basement!.id}`)).toHaveAttribute("aria-checked", "true");

  await page.getByTestId("mode-finish").click();
  await page.getByTestId("view-3d").click();
  await page.getByTestId("open-3d-panel").click();
  await page.getByRole("tab", { name: "Show" }).or(page.getByText("Show", { exact: true })).first().click();
  await page.getByTestId(`show-floors-${basement!.id}`).click();
  await expect(page.getByTestId(`show-floors-${basement!.id}`)).toHaveAttribute("aria-checked", "true");
  await page.getByText("Camera", { exact: true }).first().click();
  const pool = Object.values(basement!.rooms).find((r) => r.type === "pool")!;
  await page.getByTestId(`room-view-${pool.name}`).click();
  await expect(page.getByTestId("camera-interior")).toHaveAttribute("aria-checked", "true");
  expect(errors).toEqual([]);
});
