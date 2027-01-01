import { expect, test, type Page } from "@playwright/test";
import { createHouse, freshEditor } from "./support";

const drawn = (page: Page) => page.evaluate(() => (window as unknown as { __draws: number }).__draws);

test("the 3D view rests while nothing changes, and wakes for a new light and a turn", async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __draws: number };
    w.__draws = 0;
    const gl = WebGL2RenderingContext.prototype;
    const draw = gl.drawElements;
    gl.drawElements = function (...args) {
      // The editor's own view, not the pictures drawn for covers.
      if ((this.canvas as HTMLCanvasElement).className === "three-canvas") w.__draws++;
      return draw.apply(this, args);
    };
  });
  await freshEditor(page);
  await createHouse(page);
  await page.getByTestId("mode-exterior").click();
  await expect(page.locator("canvas.three-canvas")).toBeVisible();
  const rests = () =>
    expect(async () => {
      const before = await drawn(page);
      await page.waitForTimeout(400);
      expect(before).toBeGreaterThan(0);
      expect(await drawn(page)).toBe(before);
    }).toPass({ timeout: 30_000 });
  await rests();

  let before = await drawn(page);
  await page.getByTestId("exterior-day").click();
  await expect.poll(() => drawn(page)).toBeGreaterThan(before);
  await rests();

  before = await drawn(page);
  const box = (await page.locator("canvas.three-canvas").boundingBox())!;
  await page.mouse.move(box.x + 60, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 160, box.y + box.height / 2, { steps: 3 });
  await page.mouse.up();
  await expect.poll(() => drawn(page)).toBeGreaterThan(before);
});
