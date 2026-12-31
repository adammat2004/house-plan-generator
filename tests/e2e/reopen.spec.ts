import { expect, test, type Page } from "@playwright/test";
import { freshHome, getProject, addOutside, openOutsideList } from "./support";

const porches = async (page: Page) => {
  const project = await getProject(page);
  const open = project.plans.find((p) => p.id === project.activePlanId)!;
  return open.document.levels.flatMap((l) => Object.values((l as unknown as { elements?: Record<string, { kind: string }> }).elements ?? {})).filter((e) => e.kind === "porch").length;
};

/** Leaves for Projects and opens the only project from there, as someone coming back to it would. */
async function reopen(page: Page) {
  await expect(page.getByTestId("save-status")).toContainText("Saved");
  await page.goto("/projects");
  await page.getByTestId("project-card").getByText("Traditional brick house").click();
  await expect(page.getByTestId("concept-board")).toBeVisible();
}

test("a reopened house carries on with the layout it was left on, not the recommended one", async ({ page }) => {
  await freshHome(page);
  await page.getByTestId("home-style-traditional_brick").click();
  await expect(page.getByTestId("three-view")).toBeVisible();
  await addOutside(page, "porch");
  await expect.poll(() => porches(page)).toBe(1);
  const left = (await getProject(page)).activePlanId;

  await reopen(page);
  // The case that went wrong: another layout is the recommended one.
  const recommended = page.locator(".layout-card").filter({ hasText: "Recommended" });
  await expect(recommended).toHaveCount(1);
  await expect(recommended).not.toContainText("Most compact");

  await page.getByTestId("mode-exterior").click();
  await openOutsideList(page);
  await expect(page.getByTestId("outside-element")).toContainText("Porch");
  expect((await getProject(page)).activePlanId).toBe(left);
  expect(await porches(page)).toBe(1);

  // Interior goes to the same house.
  await reopen(page);
  await page.getByTestId("mode-interior").click();
  await expect(page.getByTestId("interior-panel")).toBeVisible();
  expect((await getProject(page)).activePlanId).toBe(left);
});
