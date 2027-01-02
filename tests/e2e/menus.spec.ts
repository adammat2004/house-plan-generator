import { expect, test, type Page } from "@playwright/test";
import { createHouse, freshEditor } from "./support";

/** Every entry of the open menu can be scrolled to and is what's under the pointer there; the menu is inside the window. */
async function expectUsable(page: Page) {
  const panel = page.locator(".menu-panel:popover-open");
  await expect(panel).toHaveCount(1);
  const box = (await panel.boundingBox())!;
  const view = page.viewportSize()!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(view.width);
  expect(box.y + box.height).toBeLessThanOrEqual(view.height);
  const covered = await panel.evaluate((el) =>
    [...el.querySelectorAll("button")]
      .filter((b) => {
        b.scrollIntoView({ block: "nearest" });
        const r = b.getBoundingClientRect();
        return !b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      })
      .map((b) => b.textContent),
  );
  expect(covered).toEqual([]);
}

test.describe("Pop-up menus", () => {
  for (const height of [900, 560, 300]) {
    test(`are wholly visible in a window ${height} px high`, async ({ page }) => {
      await freshEditor(page);
      await createHouse(page);
      await page.keyboard.press("1");
      await page.keyboard.press("u");
      await expect(page.getByTestId("furniture-catalog")).toBeVisible();
      await page.setViewportSize({ width: 1280, height });

      for (const menu of ["tool-more", "file-menu", "versions-menu"]) {
        await page.getByTestId(menu).click();
        await expectUsable(page);
        await page.keyboard.press("Escape");
        await expect(page.locator(".menu-panel:popover-open")).toHaveCount(0);
      }

      // Still usable when the window shrinks around it, and picking an entry closes it.
      await page.getByTestId("tool-more").click();
      await page.setViewportSize({ width: 1100, height: Math.max(height - 100, 280) });
      await expectUsable(page);
      await page.getByTestId("toggle-grid").click();
      await expect(page.locator(".menu-panel:popover-open")).toHaveCount(0);
    });
  }
});
