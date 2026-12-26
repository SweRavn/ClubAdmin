// SPDX-License-Identifier: AGPL-3.0-only
// The text editor (P3.28, ADR 0088) on an exercise: Erik writes formatted
// text, puts a picture in it at the cursor and uses it in another field; the
// same with the keyboard alone, on a phone's width and without JavaScript.
import { fileURLToPath } from "node:url";

import { expect, type Locator, type Page, test } from "@playwright/test";

import { CLUBS, loginAs, PERSONAS } from "./personas.ts";

test.describe.configure({ mode: "serial" });

const LIBRARY = `/clubs/${CLUBS.svk}/training`;
const DRAWING = fileURLToPath(
  new URL("../../../docs/demodata/training/triangle-480.webp", import.meta.url),
);
const TITLE = `Skriven ${Date.now().toString(36)}`;
const PICTURE = /!\[Tre i en triangel\]\(picture:[0-9a-f-]{36}\)/;
let exercise = "";

const field = (page: Page, name: string) => {
  const root = page.getByTestId(`editor-${name}`);
  return {
    root,
    text: root.getByRole("textbox"),
    stored: root.locator("textarea"),
    tool: (tool: string): Locator => page.getByTestId(`editor-${name}-${tool}`),
  };
};
/** The editor has been fetched and has taken every field's place. */
const ready = async (page: Page) => {
  for (const name of ["purpose", "instructions", "variations", "coachingPoints"])
    await expect(page.getByTestId(`editor-${name}`)).toHaveAttribute("data-editor", "on");
};
/** As a program puts it on the clipboard; the page reads it as any paste. */
const paste = (to: Locator, data: Record<string, string>) =>
  to.evaluate((el, data) => {
    const clipboardData = new DataTransfer();
    for (const [type, value] of Object.entries(data)) clipboardData.setData(type, value);
    el.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
    );
  }, data);

test("a formatted text with a picture is written, used twice, saved and read", async ({ page }) => {
  await loginAs(page, PERSONAS.erik, { returnTo: `${LIBRARY}/new` });
  await ready(page);
  await page.getByTestId("training-create-form").locator('[name="title"]').fill(TITLE);
  const { text, stored, tool } = field(page, "instructions");
  await text.click();
  // Markdown typed is what it means.
  await page.keyboard.type(
    "## Så börjar ni\nPassa **två och två**, lugnt.\n- Räkna\nByt plats\n\nSlut.",
  );
  await expect(text.getByRole("heading", { level: 2 })).toHaveText("Så börjar ni");
  await expect(text.locator("strong")).toHaveText("två och två");
  await expect(text.locator("li")).toHaveText(["Räkna", "Byt plats"]);
  expect(await stored.inputValue()).toBe(
    "## Så börjar ni\n\nPassa **två och två**, lugnt.\n\n- Räkna\n- Byt plats\n\nSlut.",
  );
  // With the buttons.
  await text.getByText("Slut.").selectText();
  await tool("em").click();
  await expect(tool("em")).toHaveAttribute("aria-pressed", "true");
  await tool("undo").click();
  await expect(stored).toHaveValue(/\n\nSlut\.$/);

  // The picture goes in where the cursor is: after the first paragraph.
  await text.locator("p").first().click();
  await page.keyboard.press("End");
  await tool("picture").click();
  const dialog = page.getByTestId("editor-picture-dialog");
  await dialog.getByTestId("editor-picture-file").setInputFiles(DRAWING);
  await dialog.getByTestId("editor-picture-alt").fill("Tre i en triangel");
  await dialog.getByTestId("editor-picture-done").click();
  await expect(dialog).toHaveCount(0);
  // Shown from this browser while the server makes its images.
  await expect(text.getByRole("img", { name: "Tre i en triangel" })).toHaveAttribute(
    "src",
    /^blob:/,
  );
  await page.keyboard.type("Efter bilden.");
  await expect(stored).toHaveValue(
    new RegExp(`lugnt\\.\\n\\n${PICTURE.source}\\n\\nEfter bilden\\.\\n\\n- Räkna`),
  );

  // The same picture in another field, without another upload.
  const variations = field(page, "variations");
  await variations.text.click();
  await variations.tool("picture").click();
  await dialog.getByTestId("editor-picture-known").click();
  await expect(dialog.getByTestId("editor-picture-alt")).toHaveValue("Tre i en triangel");
  await dialog.getByTestId("editor-picture-done").click();
  await expect(variations.stored).toHaveValue(PICTURE);

  await page.getByTestId("training-create").click();
  await page.waitForURL(/\/edit\?saved=1/);
  exercise = new URL(page.url()).pathname.replace(/\/edit$/, "");
  await ready(page);
  // Not in the list of pictures too: it stands in the texts.
  await expect(page.getByTestId("picture-row")).toHaveCount(0);
  // Nothing was changed: leaving does not ask.
  await page.getByTestId("training-read").click();
  const version = page.getByTestId("training-version");
  await expect(version.locator("strong")).toHaveText("två och två");
  await expect(version.getByTestId("text-picture")).toHaveCount(2);
  await expect(version.getByTestId("training-picture")).toHaveCount(0);
});

test("what is pasted becomes what the text can have, never HTML", async ({ page }) => {
  await loginAs(page, PERSONAS.erik, { returnTo: `${exercise}/edit` });
  await ready(page);
  const { text, stored } = field(page, "coachingPoints");
  await text.click();
  await paste(text, {
    "text/html": `<h1>Rubrik</h1><p style="color:red" onclick="window.bad=1">Hej <b>alla</b>
      <a href="javascript:window.bad=1">fel</a> <a href="https://example.org/a">rätt</a></p>
      <img src="https://example.org/x.png" onerror="window.bad=1"><script>window.bad=1</script>
      <ul><li>Ett<ul><li>Under</li></ul></li></ul>
      <figure data-picture="0199a000-0000-7000-8000-000000000001" data-alt="x"></figure>`,
    "text/plain": "x",
  });
  const value = await stored.inputValue();
  // No headings in this field, no images from elsewhere, no other exercise's pictures.
  expect(value).toContain("Hej **alla** fel [rätt](https://example.org/a)");
  expect(value).toContain("- Ett");
  expect(value).toContain("- Under");
  expect(value).not.toMatch(/[<>#]|picture:|javascript|x\.png/);
  await expect(text.locator("img, script, h1, h2, [style], [onclick]")).toHaveCount(0);
  expect(await page.evaluate(() => (window as { bad?: number }).bad)).toBeUndefined();
  // Google Docs: all of it in a <b> that is not bold, and the bold words in a span.
  await page.keyboard.press("Control+z");
  await paste(text, {
    "text/html": `<b style="font-weight:normal;"><p><span style="font-weight:400">Se </span>
      <span style="font-weight:700;font-style:italic">upp</span></p></b>`,
  });
  await expect(stored).toHaveValue(/^Se (\*\*\*upp\*\*\*|\*\*_upp_\*\*|_\*\*upp\*\*_)$/);
  // Undone in one step; plain text is read as Markdown.
  await page.keyboard.press("Control+z");
  await expect(stored).toHaveValue("");
  await paste(text, { "text/plain": "1. Lugnt\n2. **Snabbt**" });
  await expect(stored).toHaveValue("1. Lugnt\n2. **Snabbt**");
});

test("everything can be done with the keyboard", async ({ page }) => {
  await loginAs(page, PERSONAS.erik, { returnTo: `${exercise}/edit` });
  await ready(page);
  const { root, text, stored, tool } = field(page, "purpose");
  await expect(root.getByRole("toolbar", { name: "Formatering: Syfte" })).toBeVisible();
  await expect(text).toHaveAccessibleName("Syfte");
  // One stop for the toolbar, arrows in it, then the text.
  await tool("strong").focus();
  await page.keyboard.press("ArrowRight");
  await expect(tool("em")).toBeFocused();
  await page.keyboard.press("End");
  await expect(tool("emoji")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(tool("strong")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(text).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(tool("strong")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(text).toBeFocused();
  await page.keyboard.type("Fart");
  await page.keyboard.press("Control+b");
  await page.keyboard.type(" se ");
  await page.keyboard.press("Control+k");
  const dialog = page.getByTestId("editor-link-dialog");
  await expect(dialog.getByTestId("editor-link-address")).toBeFocused();
  await page.keyboard.type("inte en adress");
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("alert")).toContainText("https://example.org");
  await page.keyboard.press("Control+a");
  await page.keyboard.type("example.org/regler");
  await page.keyboard.press("Tab");
  await page.keyboard.type("reglerna");
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(text).toBeFocused();
  await expect(stored).toHaveValue("**Fart** se [reglerna](https://example.org/regler)");
  // Escape closes a dialog and nothing else.
  await page.keyboard.press("Control+k");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(text).toBeFocused();
  // Longer than the field takes: refused, and said.
  await paste(text, { "text/plain": "a".repeat(2000) });
  await expect(page.getByTestId("editor-purpose-status")).toContainText("2000");
  await expect(stored).toHaveValue("**Fart** se [reglerna](https://example.org/regler)");
  await page.getByTestId("training-save").press("Enter");
  await expect(page.getByTestId("notice")).toBeVisible();
  await page.goto(exercise);
  await expect(
    page.getByTestId("training-version").getByRole("link", { name: "reglerna" }),
  ).toHaveAttribute("href", "https://example.org/regler");
});

test("on a phone nothing is wider than the page", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await loginAs(page, PERSONAS.erik, { returnTo: `${exercise}/edit` });
  await ready(page);
  const { text, tool } = field(page, "instructions");
  await expect(text.locator("figure")).toHaveCount(1);
  const wide = () =>
    page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
  expect(await wide()).toBeLessThanOrEqual(0);
  await text.locator("figure").click();
  await expect(tool("link")).toHaveAttribute("aria-disabled", "true");
  await text.locator("p").first().click();
  await tool("link").click();
  await expect(page.getByTestId("editor-link-dialog")).toBeInViewport({ ratio: 1 });
  expect(await wide()).toBeLessThanOrEqual(0);
});

test("what is typed before the editor has come goes on in it", async ({ page }) => {
  await loginAs(page, PERSONAS.erik, { returnTo: `/clubs/${CLUBS.svk}` });
  let open = () => {};
  const opened = new Promise<void>((resolve) => (open = resolve));
  await page.route("**/editor-texts/**", async (route) => {
    await opened;
    await route.continue();
  });
  await page.goto(`${exercise}/edit`);
  const { text, stored } = field(page, "coachingPoints");
  await stored.click();
  await page.keyboard.press("Control+a");
  await page.keyboard.type("Ett **två** tre");
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowLeft");
  open();
  await ready(page);
  // The cursor is where it was.
  await expect(text).toBeFocused();
  await page.keyboard.type("!");
  await expect(stored).toHaveValue("Ett **två!** tre");
});

test("the editor's words are fetched once for all fields of a page", async ({ page }) => {
  await loginAs(page, PERSONAS.erik, { returnTo: `/clubs/${CLUBS.svk}` });
  let asked = 0;
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/editor-texts/")) asked++;
  });
  await page.goto(`${exercise}/edit`);
  await ready(page);
  expect(asked).toBe(1);
});

test("a field whose editor cannot be fetched is written in as it is", async ({ page }) => {
  await loginAs(page, PERSONAS.erik, { returnTo: `/clubs/${CLUBS.svk}` });
  await page.route("**/editor-texts/**", (route) => route.abort());
  await page.goto(`${exercise}/edit`);
  const { root, stored } = field(page, "coachingPoints");
  await expect(root).toHaveAttribute("data-editor", "failed");
  await expect(root.getByText("Skriv **fetstil** med två stjärnor")).toBeVisible();
  await stored.fill("**Plats**");
  await page.getByTestId("training-save").click();
  await expect(page.getByTestId("notice")).toBeVisible();
  await expect(stored).toHaveValue("**Plats**");
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });
  test("the field is written in as it is", async ({ page }) => {
    await loginAs(page, PERSONAS.erik, { returnTo: `${exercise}/edit` });
    const { root, stored } = field(page, "coachingPoints");
    await expect(root.getByRole("toolbar")).toBeHidden();
    await expect(page.getByText("Skriv **fetstil** med två stjärnor")).toBeVisible();
    await expect(root.getByLabel("Att tänka på för ledaren", { exact: true })).toBeVisible();
    await stored.fill("**Lugnt**");
    // The picture's line is there to see and stays.
    await expect(field(page, "instructions").stored).toHaveValue(PICTURE);
    await page.getByTestId("training-save").click();
    await expect(page.getByTestId("notice")).toBeVisible();
    await page.goto(exercise);
    await expect(
      page.getByTestId("training-version").getByText("Lugnt", { exact: true }),
    ).toBeVisible();
    await expect(page.getByTestId("text-picture")).toHaveCount(2);
  });
});

test("a picture taken out of the texts is gone from the exercise", async ({ page }) => {
  await loginAs(page, PERSONAS.erik, { returnTo: `${exercise}/edit` });
  await ready(page);
  for (const name of ["instructions", "variations"]) {
    const { text, tool, stored } = field(page, name);
    await text.locator("figure").click();
    await expect(text.locator(".ProseMirror-selectednode")).toHaveCount(1);
    await tool("picture").click();
    await page.getByTestId("editor-picture-remove").click();
    await expect(stored).not.toHaveValue(PICTURE);
  }
  await page.getByTestId("training-save").click();
  await expect(page.getByTestId("notice")).toBeVisible();
  await page.goto(exercise);
  await expect(page.getByTestId("training-version")).toBeVisible();
  await expect(page.getByTestId("text-picture")).toHaveCount(0);
  await expect(page.getByTestId("training-picture")).toHaveCount(0);
  await page.getByTestId("training-remove").click();
  await expect(page.getByTestId("notice")).toHaveText("Borttaget ur banken.");
});
