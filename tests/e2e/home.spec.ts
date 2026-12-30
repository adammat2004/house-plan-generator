import { expect, test } from "@playwright/test";
import { createHouse, freshHome, getDoc, getProject, level } from "./support";

test.describe("Home screen and project library", () => {
  test.beforeEach(async ({ page }) => {
    await freshHome(page);
  });

  test("starts from a template, lists it as a recent project and reopens it", async ({ page }) => {
    await page.getByTestId("template-card").first().click();
    await expect(page.getByTestId("plan-canvas")).toBeVisible();
    await expect(page).toHaveURL(/\/editor\?project=/);
    const project = await getProject(page);
    expect(project.name).toBe("3 Bed Bungalow");
    expect(project.brief.bedrooms).toBe(3);
    const rooms = Object.values(level(await getDoc(page)).rooms);
    expect(rooms.filter((r) => r.type.includes("bedroom"))).toHaveLength(3);

    await page.getByTestId("home-link").click();
    const card = page.getByTestId("project-card");
    await expect(card).toHaveCount(1);
    await expect(card).toContainText("3 Bed Bungalow");
    await card.getByRole("link").click();
    await expect(page.getByTestId("plan-canvas")).toBeVisible();
    expect((await getProject(page)).name).toBe("3 Bed Bungalow");
  });

  test("keeps several projects apart, newest edited first, and searches them", async ({ page }) => {
    await page.getByTestId("start-dimensions").click();
    await createHouse(page, { name: "Cottage", width: "7" });
    await page.getByTestId("home-link").click();

    await page.getByTestId("start-dimensions").click();
    // The form starts fresh rather than showing the last project's values.
    await expect(page.getByTestId("new-project-name")).toHaveValue("My House");
    await createHouse(page, { name: "Farmhouse", width: "12" });
    expect(level(await getDoc(page)).envelope.wallIds).toHaveLength(4);
    await page.getByTestId("home-link").click();

    const cards = page.getByTestId("project-card");
    await expect(cards).toHaveCount(2);
    await expect(cards.nth(0)).toContainText("Farmhouse");
    await expect(cards.nth(1)).toContainText("Cottage");

    await page.getByTestId("project-search").fill("cott");
    await expect(cards).toHaveCount(1);
    await expect(cards).toContainText("Cottage");
    await page.getByTestId("project-search").fill("nothing like this");
    await expect(page.getByTestId("no-results")).toBeVisible();
    await page.getByTestId("project-search").fill("");

    // Each project reopens with its own plan.
    await cards.filter({ hasText: "Cottage" }).getByRole("link").click();
    await expect(page.getByTestId("plan-canvas")).toBeVisible();
    expect((await getProject(page)).name).toBe("Cottage");
  });

  test("renames, duplicates and deletes projects from the card menu", async ({ page }) => {
    await page.getByTestId("start-scratch").click();
    await expect(page.getByTestId("method-scratch")).toHaveAttribute("aria-checked", "true");
    await page.getByTestId("new-project-submit").click();
    await expect(page.getByTestId("plan-canvas")).toBeVisible();
    await expect(page.getByTestId("tool-wall")).toHaveAttribute("aria-pressed", "true");
    await page.getByTestId("home-link").click();

    const cards = page.getByTestId("project-card");
    await expect(cards.first()).toContainText("My House");
    await cards.first().getByLabel(/Actions for/).click();
    await page.getByRole("menuitem", { name: "Rename…" }).click();
    await page.getByRole("dialog").getByLabel("Project name").fill("Studio");
    await page.getByRole("button", { name: "Rename", exact: true }).click();
    await expect(cards.first()).toContainText("Studio");

    await cards.first().getByLabel(/Actions for/).click();
    await page.getByRole("menuitem", { name: "Duplicate" }).click();
    await expect(cards).toHaveCount(2);
    await expect(page.getByText("Studio copy")).toBeVisible();

    await cards.filter({ hasText: "Studio copy" }).getByLabel(/Actions for/).click();
    await page.getByRole("menuitem", { name: "Delete…" }).click();
    await page.getByTestId("confirm-delete").click();
    await expect(cards).toHaveCount(1);
    await expect(cards).toContainText("Studio");

    // The library survives a reload.
    await page.reload();
    await expect(cards).toHaveCount(1);
  });

  test("records project details and previews the outline before creating", async ({ page }) => {
    await page.getByTestId("new-project").click();
    await expect(page.getByTestId("new-project-page")).toBeVisible();
    await page.getByTestId("method-dimensions").click();
    await page.getByTestId("new-width").fill("12");
    await page.getByTestId("new-depth").fill("9");
    const preview = page.getByTestId("new-project-preview");
    await expect(preview).toContainText("12.00 × 9.00 m outside");
    await page.getByTestId("new-width").fill("-1");
    await expect(preview).toContainText("Width must be a positive number");
    await page.getByTestId("new-width").fill("12");

    // Location and project type are folded under More details.
    await page.getByTestId("new-more").locator("summary").click();
    await page.getByTestId("new-project-location").selectOption("ireland");
    await page.getByRole("checkbox", { name: /Extension/ }).click();
    await expect(page.getByTestId("new-more")).toContainText("Ireland · Extension");
    await createHouse(page, { name: "Kitchen extension" });
    const project = (await getProject(page)) as unknown as { name: string; details: unknown };
    expect(project.name).toBe("Kitchen extension");
    expect(project.details).toEqual({ location: "ireland", type: "extension" });
  });

  test("imports a project file as a new project and reports bad files", async ({ page }) => {
    await page.getByTestId("template-card").nth(3).click();
    await expect(page.getByTestId("plan-canvas")).toBeVisible();
    await page.getByTestId("file-menu").click();
    const downloadPromise = page.waitForEvent("download");
    await page.getByTestId("save-project-file").click();
    const path = await (await downloadPromise).path();
    await page.getByTestId("home-link").click();

    await page.getByTestId("start-import").click();
    const input = page.getByTestId("new-import-input");
    await input.setInputFiles({ name: "broken.json", mimeType: "application/json", buffer: Buffer.from("{ nope") });
    await expect(page.getByTestId("new-project-form")).toContainText("not valid JSON");
    await page.getByTestId("new-project-submit").click();
    await expect(page.getByTestId("new-project-form").getByRole("alert")).toContainText("Choose a project file");

    await input.setInputFiles(path!);
    await expect(page.getByTestId("new-project-name")).toHaveValue("1 Bed Annexe");
    await expect(page.getByTestId("new-project-preview")).toContainText("m outside");
    await page.getByTestId("new-project-submit").click();
    await expect(page.getByTestId("plan-canvas")).toBeVisible();
    await page.getByTestId("home-link").click();
    await expect(page.getByTestId("project-card")).toHaveCount(2);
  });

  test("a style card starts a house in that look and opens it on the outside", async ({ page }) => {
    await page.getByTestId("home-style-traditional_brick").click();
    await expect(page).toHaveURL(/\/editor\?project=/);
    await expect(page.getByTestId("add-outside")).toBeVisible();
    await expect.poll(() => page.evaluate(() => (window.__floorPlanEditor!.getSession() as { show3d: boolean }).show3d)).toBe(true);
    const project = (await getProject(page)) as unknown as { name: string; appearance: { exterior: string; roofForm: string } };
    expect(project.name).toBe("Traditional brick house");
    expect(project.appearance).toMatchObject({ exterior: "brick", roofForm: "hipped" });

    await page.getByTestId("home-link").click();
    await expect(page.getByTestId("project-card")).toContainText("Traditional brick house");
  });

  test("the outside alone starts a house of the shape, size and storeys chosen, with no floor plan to do first", async ({ page }) => {
    await page.getByTestId("start-shape-L").click();
    await page.getByTestId("start-size-small").click();
    await page.getByTestId("start-storeys-1").click();
    await page.getByTestId("home-style-farmhouse").click();
    await expect(page).toHaveURL(/\/editor\?project=/);
    await expect(page.getByTestId("mode-exterior")).toHaveAttribute("aria-current", "page");
    await expect(page.getByTestId("add-outside")).toBeVisible();
    const { levels } = await getDoc(page);
    expect(levels).toHaveLength(1);
    expect(levels[0].envelope.wallIds).toHaveLength(6);
  });

  test("Design it sends the description and photo to the chat as its first message", async ({ page }) => {
    let sent: { text: string; photo?: { mediaType: string; data: string }; context?: { tab: string } } | null = null;
    await page.route("**/api/design/agent", async (route) => {
      if (route.request().method() === "GET") return route.fulfill({ json: { available: true, model: "test" } });
      sent = route.request().postDataJSON();
      const result = { reply: "I put white render on every wall.", changes: [], failures: [], unsupported: [], document: (sent as unknown as { document: unknown }).document };
      return route.fulfill({ body: `${JSON.stringify({ type: "result", result })}\n`, headers: { "content-type": "application/x-ndjson" } });
    });
    await expect(page.getByTestId("home-design-it")).toBeDisabled();
    await page.getByTestId("home-brief").fill("White render and slate, with a porch");
    // A 1×1 PNG stands in for a photo of a house.
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==", "base64");
    await page.getByTestId("home-photo-input").setInputFiles({ name: "house.png", mimeType: "image/png", buffer: png });
    await expect(page.getByTestId("home-photo")).toContainText("house.png");
    await page.getByTestId("home-design-it").click();

    await expect(page).toHaveURL(/\/editor\?project=/);
    await expect(page.getByTestId("assistant-user")).toContainText("White render and slate, with a porch");
    await expect(page.getByTestId("assistant-photo")).toBeVisible();
    await expect(page.getByTestId("assistant-turn")).toContainText("white render on every wall");
    expect(sent!.text).toBe("White render and slate, with a porch");
    expect(sent!.photo?.mediaType).toBe("image/jpeg");
    expect(sent!.context?.tab).toBe("exterior");

    // Sent once: a reload doesn't ask again.
    await page.reload();
    await page.getByTestId("mode-plan").click();
    await expect(page.getByTestId("chat-column")).toBeVisible();
    await expect(page.getByTestId("assistant-user")).toHaveCount(0);
  });

  test("Design it builds the house from a photo it reads first, then sends the words", async ({ page }) => {
    const reading = {
      isHouse: true,
      isRoom: false,
      summary: "A two-storey farmhouse in white weatherboard with a red door.",
      storeys: 2,
      shape: "rectangle",
      frontage: null,
      frontDoorAt: null,
      style: "farmhouse",
      roof: { form: "gabled", finish: "zinc", pitch: 45, gables: "front" },
      walls: { finish: "weatherboard", colour: "white" },
      upperWalls: null,
      accents: [],
      frames: "black",
      frontDoor: "red",
      windows: { style: "grid", shutters: false },
      frontWindows: { ground: 2, upper: 3 },
      bays: [],
      garage: { cars: 0, side: "left" },
      porch: { size: "wide", roof: "flat" },
      chimneys: [{ side: "left" }],
      dormers: null,
      notMatched: ["a garage door"],
    };
    let read = 0;
    await page.route("**/api/design/house-photo", (route) => {
      read++;
      return route.fulfill({ json: { reading, model: "test" } });
    });
    let sent: { text: string; photo?: unknown; appearance?: { roofForm?: string } } | null = null;
    await page.route("**/api/design/agent", async (route) => {
      if (route.request().method() === "GET") return route.fulfill({ json: { available: true, model: "test" } });
      sent = route.request().postDataJSON();
      const result = { reply: "Noted.", changes: [], failures: [], unsupported: [], document: (sent as unknown as { document: unknown }).document };
      return route.fulfill({ body: `${JSON.stringify({ type: "result", result })}\n`, headers: { "content-type": "application/x-ndjson" } });
    });
    await page.getByTestId("home-brief").fill("Like this, with four bedrooms");
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==", "base64");
    await page.getByTestId("home-photo-input").setInputFiles({ name: "house.png", mimeType: "image/png", buffer: png });
    await page.getByTestId("home-design-it").click();

    await expect(page).toHaveURL(/\/editor\?project=/);
    const turns = page.getByTestId("assistant-turn");
    await expect(turns.first()).toContainText("white weatherboard with a red door");
    await expect(turns.first()).toContainText("A 45° gabled zinc roof, gable to the street");
    await expect(turns.first()).toContainText("A garage door");
    await expect(page.getByTestId("assistant-photo")).toBeVisible();
    // The words still go to the chat, without the photo: it's already matched.
    await expect(turns.nth(1)).toContainText("Noted.");
    expect(read).toBe(1);
    expect(sent!.text).toBe("Like this, with four bedrooms");
    expect(sent!.photo).toBeUndefined();
    expect(sent!.appearance?.roofForm).toBe("gabled");
  });

  test("explains a missing project instead of opening an empty editor", async ({ page }) => {
    await page.goto("/editor?project=does-not-exist");
    await expect(page.getByTestId("project-unavailable")).toContainText("doesn't exist");
    await page.getByRole("link", { name: "Back to projects" }).click();
    await expect(page.getByTestId("start-rooms")).toBeVisible();
  });
});
