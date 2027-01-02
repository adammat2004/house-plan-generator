import { expect, test, type Page } from "@playwright/test";
import { addOutside, createHouse, freshEditor, getDoc } from "./support";

type Thing = { id: string; kind: string; style?: string; width: number };
type Floor = { grounds?: Record<string, Thing>; elements?: Record<string, Thing>; openings: Record<string, Thing & { shape?: string }> };
const ground = async (page: Page) => (await getDoc(page)).levels[0] as unknown as Floor;
const of = (things: Record<string, Thing> | undefined, kind: string) => Object.values(things ?? {}).find((t) => t.kind === kind);

test("a pool, a pool house and gates are added to the garden and given another look", async ({ page }) => {
  await freshEditor(page);
  await createHouse(page, { width: "16", depth: "10" });
  await page.getByTestId("mode-exterior").click();
  await expect(page.getByTestId("three-view")).toBeVisible();
  await addOutside(page, "pool");
  await page.getByTestId("ground-style").selectOption("freeform");
  await expect.poll(async () => of((await ground(page)).grounds, "pool")?.style).toBe("freeform");
  await addOutside(page, "garden_room");
  await page.getByTestId("ground-style").selectOption("pool_house");
  await expect.poll(async () => of((await ground(page)).grounds, "garden_room")).toMatchObject({ style: "pool_house", width: 7 });
  await addOutside(page, "gates");
  await expect.poll(async () => Object.keys((await ground(page)).grounds ?? {}).length).toBe(3);
  // The look and the size it brings are one step back.
  await page.keyboard.press("ControlOrMeta+z");
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => of((await ground(page)).grounds, "garden_room")?.style ?? "studio").toBe("studio");
});

test("a portico, a glass wall and a round window go on the house, and solar panels in its roof", async ({ page }) => {
  await freshEditor(page);
  await createHouse(page, { width: "16", depth: "10" });
  await page.getByTestId("mode-exterior").click();
  await expect(page.getByTestId("three-view")).toBeVisible();
  await addOutside(page, "porch");
  await page.getByTestId("porch-style").selectOption("portico");
  await expect.poll(async () => of((await ground(page)).elements, "porch")).toMatchObject({ style: "portico", width: 6.4 });
  await addOutside(page, "glass_wall");
  await expect.poll(async () => of((await ground(page)).openings, "window")).toMatchObject({ style: "panes", width: 4.6 });
  await addOutside(page, "glass_doors");
  await expect.poll(async () => of((await ground(page)).openings, "door")?.width).toBe(3.6);
  await addOutside(page, "window");
  await page.getByRole("radio", { name: "Round" }).click();
  await expect.poll(async () => Object.values((await ground(page)).openings).some((o) => o.shape === "round")).toBe(true);
  await addOutside(page, "solar");
  await expect(page.getByTestId("element-solar")).toBeVisible();
});
