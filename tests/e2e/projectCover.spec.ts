import { expect, test } from "@playwright/test";
import { createHouse, freshEditor } from "./support";

test.describe("The house's picture on Home", () => {
  test.beforeEach(async ({ page }) => {
    await freshEditor(page);
  });

  test("puts the house from the garden on the project's card on Home", async ({ page }) => {
    await createHouse(page, { width: "10", depth: "9", name: "Cover house" });
    // The cover is drawn once the plan has stayed the same for a few seconds.
    await page.waitForTimeout(7000);
    await page.getByTestId("home-link").click();
    const card = page.getByTestId("project-card").filter({ hasText: "Cover house" });
    await expect(card.getByTestId("project-cover")).toBeVisible({ timeout: 10_000 });
    await expect(card.getByTestId("project-cover")).toHaveAttribute("src", /^blob:/);
  });
});
