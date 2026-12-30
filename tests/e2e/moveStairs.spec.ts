import { expect, test } from "@playwright/test";
import { applyCommand } from "@/domain/commands";
import { addFilledFloor } from "@/domain/design/fillFloor";
import { stairsOutOfHall } from "@/domain/design/moveStairs";
import type { PlanDocument } from "@/domain/plan/types";
import { projectFromPlan } from "@/domain/project/schema";
import { buildTemplatePlan, PROJECT_TEMPLATES } from "@/domain/project/templates";
import { freshHome, getDoc } from "./support";

/** The three-bed bungalow with a floor added while its hall was pinned, so the stairs went into the living space. */
function stairsInLiving(): PlanDocument {
  const doc = buildTemplatePlan(PROJECT_TEMPLATES.find((t) => t.id === "bungalow-3")!, "t")!;
  const hall = Object.values(doc.levels[0].rooms).find((r) => r.type === "hall")!;
  const pin = (d: PlanDocument, locked: boolean) => {
    const result = applyCommand(d, { type: "updateRoom", roomId: hall.id, changes: { locked } });
    if (!result.ok) throw new Error("not pinned");
    return result.document;
  };
  const added = addFilledFloor(pin(doc, true), "old");
  if (!added.ok) throw new Error("no floor");
  return pin(added.document, false);
}

test("a saved house with stairs in the living space is offered the hall, and one Undo puts them back", async ({ page }) => {
  await freshHome(page);
  await page.getByTestId("start-import").click();
  const project = projectFromPlan(stairsInLiving(), { now: "2026-01-01T00:00:00Z" });
  await page.getByTestId("new-import-input").setInputFiles({ name: "house.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(project)) });
  await page.getByTestId("new-project-submit").click();
  const doc = async () => (await getDoc(page)) as unknown as PlanDocument;
  await expect(page.getByTestId("move-stairs")).toBeVisible();
  const before = await doc();
  expect(stairsOutOfHall(before)).not.toBeNull();
  await page.getByTestId("move-stairs").click();
  await expect(page.getByTestId("notice")).toContainText("The stairs now go up from Hall");
  expect(stairsOutOfHall(await doc())).toBeNull();
  await expect(page.getByTestId("move-stairs")).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+z");
  expect(await doc()).toEqual(before);
});
