import { expect } from "@playwright/test";
import { it } from "vitest";

import { addFair, openPage, openStudio, publish, staff, visit } from "./school";

const homepage = { collection: "homepage", id: "homepage" };
const bannersOf = (caption: string) =>
  ["top", "bottom"].map((id) => ({ id, type: "booking", caption }));

/** The site has one homepage, so each test puts back what it starts with. */
async function publishHomepage(noticeId: string | null = null) {
  const { state } = await staff.call("content.open", homepage);
  await publish(
    "homepage",
    ["en-GB", "fr"],
    { headline: "Visits", banners: bannersOf("Book now"), noticeId },
    { headline: "Visites", banners: bannersOf("Réserver") },
    "homepage",
    state?.revision,
  );
}

it("edits just the second booking link in the English draft while visitors keep the published page", async () => {
  await publishHomepage();
  const page = await openStudio({ width: 1440, height: 900 });
  await openPage(page, "Website", "Homepage");
  const preview = page.frameLocator("iframe");
  const links = preview.getByRole("link", { name: "Book now" });
  // Playwright finds no place to click in a frame that is made smaller.
  await page.getByRole("button", { name: "As on a phone" }).click();
  await links.nth(1).click();
  const caption = page.getByRole("textbox", { name: "Caption" });
  await expect(caption).toBeFocused();
  const release = Promise.withResolvers<void>();
  await page.route("**/staff/call", async (route) => {
    if (route.request().postData()?.includes("content.save_draft")) await release.promise;
    await route.continue();
  });
  try {
    await caption.fill("Book a visit");
    await expect(preview.getByRole("link", { name: "Book a visit" })).toBeVisible();
    await expect(links).toHaveCount(1);
  } finally {
    release.resolve();
  }
  await expect
    .poll(async () =>
      (await staff.call("content.open", homepage)).languages.map(({ values }) => values["banners"]),
    )
    .toMatchObject([
      [
        { id: "top", caption: "Book now" },
        { id: "bottom", caption: "Book a visit" },
      ],
      bannersOf("Réserver"),
    ]);
  await page.getByRole("button", { name: /^French/u }).click();
  await expect(preview.getByRole("link", { name: "Réserver" })).toHaveCount(2);
  await page.getByRole("button", { name: "Go to field" }).press("Enter");
  await page.getByRole("menuitem", { name: "Welcome" }).press("Enter");
  await expect(page.getByRole("textbox", { name: "Welcome" })).toBeFocused();
  await page.getByRole("button", { name: "Add a section" }).click();
  await expect(page.getByRole("menuitem", { name: "Booking v1" })).toHaveCount(0);
  await page.getByRole("menuitem", { name: "Booking v2" }).click();
  await expect(page.getByRole("textbox", { name: "Note", exact: true })).toBeVisible();
  const published = await visit("/");
  expect(published).toContain("Book now");
  expect(published).not.toContain("Book a visit");
});

it("leads from a button in the preview to its field on a phone, and back to the page as it is now", async () => {
  await publishHomepage();
  const page = await openStudio({ width: 390, height: 844 });
  await openPage(page, "Website", "Homepage");
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  const links = page.frameLocator("iframe").getByRole("link");
  await links.filter({ hasText: "Book now" }).nth(1).click();
  const caption = page.getByRole("textbox", { name: "Caption" });
  await expect(caption).toBeFocused();
  await expect(caption).toBeInViewport();
  await caption.fill("Book a visit");
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(links.filter({ hasText: /^Book/u })).toHaveText(["Book now", "Book a visit"]);
  await page.getByRole("button", { name: "Write", exact: true }).click();
  await expect(caption).toBeFocused();
});

it("takes a French writer to the French text of shared content, and says what every language shares", async () => {
  const fair = await addFair();
  await publishHomepage(fair);
  const page = await openStudio({ width: 1440, height: 900 });
  await openPage(page, "Website", "Homepage");
  await page.getByRole("button", { name: /^French/u }).click();
  await expect(page.getByRole("group", { name: "Banners" })).toContainText(
    "What you add, move or remove here changes in every language.",
  );
  await page.getByRole("link", { name: "Open shared content" }).click();
  await page.getByRole("textbox", { name: "Title" }).fill("Fête des familles");
  await expect
    .poll(async () =>
      (await staff.call("content.open", { collection: "articles", id: fair })).languages.map(
        ({ values }) => values["title"],
      ),
    )
    .toEqual(["Spring fair", "Fête des familles"]);
});

it("comes back to the French text of a page after a look at shared content", async () => {
  await publishHomepage(await addFair());
  const page = await openStudio({ width: 1440, height: 900 });
  await openPage(page, "Website", "Homepage");
  const headline = page.getByRole("textbox", { name: "Headline" });
  const french = page.getByRole("button", { name: /^French/u });
  await french.click();
  await expect(headline).toHaveValue("Visites");
  await headline.fill("Portes ouvertes");
  await page.getByRole("button", { name: /^English/u }).click();
  await expect(headline).toHaveValue("Visits");
  await french.click();
  await expect(headline).toHaveValue("Portes ouvertes");

  await page.getByRole("link", { name: "Open shared content" }).click();
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Fête du printemps");
  await page.goBack();
  await expect(headline).toHaveValue("Portes ouvertes");
  await page.goBack();
  await expect(page).toHaveURL(/\/studio\/$/u);
});

const savedBanners = async () =>
  (await staff.call("content.open", homepage)).languages.map(({ values }) => values["banners"]);

it("restores both translations when staff put a removed banner back", async ({
  onTestFinished,
}) => {
  await publishHomepage();
  const page = await openStudio();
  onTestFinished(() => page.context().close());
  await openPage(page, "Website", "Homepage");
  const banners = page.getByRole("group", { name: "Banners" });
  await banners
    .getByRole("button", { name: /Actions for .*Book now/u })
    .last()
    .click();
  await page.getByRole("menuitem", { name: "Remove" }).click();
  await expect.poll(savedBanners).toMatchObject([[{ id: "top" }], [{ id: "top" }]]);
  await page.getByRole("button", { name: /^\d+ changes?$/u }).click();
  const changes = page.getByRole("dialog", { name: "Changed since it went online" });
  await changes
    .getByRole("button", { name: /^Put back/u })
    .first()
    .click();
  await expect.poll(savedBanners).toMatchObject([bannersOf("Book now"), bannersOf("Réserver")]);
});

it("undoes an unacknowledged caption without losing a colleague's edit to the next banner", async ({
  onTestFinished,
}) => {
  await publishHomepage();
  const page = await openStudio();
  onTestFinished(() => page.context().close());
  await openPage(page, "Website", "Homepage");
  const banners = page.getByRole("group", { name: "Banners" });
  await banners
    .getByRole("button", { name: /^Booking.*Book now/u, expanded: false })
    .first()
    .click();
  const caption = banners.getByRole("textbox", { name: "Caption" });
  let lost = false;
  await page.route("**/staff/call", async (route) => {
    if (lost || !route.request().postData()?.includes('"content.save_draft"'))
      return route.fallback();
    await route.fetch();
    lost = true;
    return route.abort();
  });
  await caption.fill("Visit us");
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  const { state, languages } = await staff.call("content.open", homepage);
  expect(languages[0]?.values["banners"]).toMatchObject([
    { id: "top", caption: "Visit us" },
    { id: "bottom", caption: "Book now" },
  ]);
  await staff.call("content.save_draft", {
    ...homepage,
    language: "en-GB",
    revision: state?.revision ?? null,
    seo: null,
    values: {
      banners: [
        { id: "top", type: "booking", caption: "Visit us" },
        { id: "bottom", type: "booking", caption: "Join us" },
      ],
    },
  });
  await caption.fill("Book now");
  await expect.poll(savedBanners).toMatchObject([
    [
      { id: "top", caption: "Book now" },
      { id: "bottom", caption: "Join us" },
    ],
    bannersOf("Réserver"),
  ]);
});
