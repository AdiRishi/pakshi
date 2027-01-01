import { expect, type Locator, type Page, type Route } from "@playwright/test";
import type { ManyAsked } from "@repo/module/contract";
import { it } from "vitest";

import {
  addClub,
  addFair,
  addGuide,
  addJumper,
  addPerson,
  advanceTo,
  emails,
  siteUrl,
  messagesOn,
  openBrowser,
  openPage,
  openStudio,
  sendEnquiry,
  settle,
  stepTo,
  staff,
  visit,
} from "./school";

const phone = { width: 390, height: 844 };
/** One green pixel, which is a picture like any other. */
const picture = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkqLf/DwAD5gHyMHhfVQAAAABJRU5ErkJggg==",
  "base64",
);

/** Fills in a day and a time, such as "2027-05-03T06:00", in the British way. */
async function fillMoment(within: Locator, moment: string) {
  const [day = "", time = ""] = moment.split("T");
  await within.getByLabel("Day and time: day").fill(day.split("-").toReversed().join("/"));
  await within.getByLabel("Day and time: time").getByRole("spinbutton").first().click();
  await within.page().keyboard.type(time.replace(":", ""));
}

/** What the Runtime has of a page that there is only one of. */
async function draftOf(name: string) {
  const { languages } = await staff.call("content.open", { collection: name, id: name });
  return languages[0]?.values;
}

it("keeps each page apart when somebody goes from one to another and back", async () => {
  const page = await openStudio();
  const open = (name: string) => openPage(page, "Website", name);
  await open("Homepage");
  await expect(page.getByLabel("Headline")).toBeVisible();
  await open("About us");
  await page.getByLabel("Motto").fill("Everybody learns");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await open("Homepage");
  await page.getByLabel("Headline").fill("Our door is open");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  expect(await draftOf("homepage")).toMatchObject({ headline: "Our door is open" });
  expect(await draftOf("about")).toMatchObject({ motto: "Everybody learns" });
});

it("goes from a direct link to another page with the menu of a phone and only the keyboard", async () => {
  const page = await openStudio(phone);
  await page.goto(new URL("/studio/content/guides", page.url()).href);
  const button = page.getByRole("button", { name: "Menu" });
  await expect(button).toContainText("Guides for families");
  await button.press("Enter");
  const menu = page.getByRole("navigation", { name: "Menu" });
  await expect(menu.getByRole("link", { name: "Guides for families" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(menu.getByRole("link", { name: "After-school clubs" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "After-school clubs" })).toBeVisible();
  await expect(menu).toBeHidden();
  await expect(page.getByRole("main")).toBeFocused();
});

it("doesn't sign somebody out again when they go back", async () => {
  const page = await openStudio();
  await openPage(page, "Orders");
  await page.getByRole("button", { name: /Your account$/u }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/studio\/orders$/u);
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
});

it("keeps what somebody writes while a film is on its way", async () => {
  const page = await openStudio();
  await openPage(page, "Website", "About us");
  const add = async (part: string) => {
    await page.getByRole("button", { name: "Add a section" }).click();
    await page.getByRole("menuitem", { name: part }).click();
  };
  await add("Words");
  await add("Film");
  const arrived = Promise.withResolvers<undefined>();
  await page.route("**/staff/uploads/**", async (route) => {
    await arrived.promise;
    await route.continue();
  });
  await page
    .locator("input[type=file]")
    .last()
    .setInputFiles({
      name: "open day.mp4",
      mimeType: "video/mp4",
      // Only a file above 2 MB travels in the parts that this test holds back.
      buffer: Buffer.alloc(3 * 1024 * 1024),
    });
  await expect(page.getByRole("progressbar")).toBeVisible();
  await page.getByLabel("Text").fill("We planted a hedge.");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  arrived.resolve(undefined);
  await expect(page.getByRole("link", { name: "open day.mp4" })).toBeVisible();
  await expect(page.getByLabel("Text")).toHaveValue("We planted a hedge.");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  expect(await draftOf("about")).toMatchObject({
    sections: [
      { type: "words", text: "We planted a hedge." },
      { type: "film", video: { $stored: { name: "open day.mp4" } } },
    ],
  });
});

it("offers to remove the old film only when no new one is on its way", async () => {
  const page = await openStudio();
  await openPage(page, "Website", "About us");
  await page.getByRole("button", { name: "Add a section" }).click();
  await page.getByRole("menuitem", { name: "Film" }).click();
  const choose = async (name: string) =>
    page
      .locator("input[type=file]")
      .last()
      .setInputFiles({
        name,
        mimeType: "video/mp4",
        // Only a file above 2 MB travels in the parts that this test holds back.
        buffer: Buffer.alloc(3 * 1024 * 1024, name),
      });
  const film = page.getByRole("group", { name: "Video" });
  const remove = film.getByRole("button", { name: "Remove", exact: true });
  await choose("old.mp4");
  await expect(film.getByRole("link", { name: "old.mp4" })).toBeVisible();
  await expect(remove).toBeVisible();

  await page.route("**/staff/uploads/**", () => {});
  await choose("new.mp4");
  await expect(film.getByRole("progressbar")).toBeVisible();
  await expect(remove).toHaveCount(0);
  await film.getByRole("button", { name: "Cancel" }).click();
  await remove.click();
  await expect(film.getByRole("link", { name: "old.mp4" })).toHaveCount(0);
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
});

it("corrects a line of the subtitles of a film", async () => {
  const page = await openStudio();
  await openPage(page, "Website", "About us");
  await page
    .getByRole("group", { name: "Subtitles" })
    .locator("input[type=file]")
    .setInputFiles({
      name: "welcome.vtt",
      mimeType: "text/vtt",
      buffer: Buffer.from(
        "WEBVTT\n\n00:01.000 --> 00:03.000\nWelcome to\n\n00:03.000 --> 00:05.000\nour skool",
      ),
    });
  await page.getByRole("button", { name: "Read and correct" }).click();
  await page.getByLabel("What is said at 0:03").fill("our school");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await expect
    .poll(async () => (await draftOf("about"))?.subtitles)
    .toMatchObject({
      $transcript: {
        lines: [
          { at: 1, end: 3, text: "Welcome to" },
          { at: 3, end: 5, text: "our school" },
        ],
      },
    });
});

it("publishes a scheduled article at six in London during summer time", async () => {
  const today = new Date("2030-07-01T12:00:00Z");
  await stepTo(today);
  const page = await openStudio(phone);
  await page.clock.setFixedTime(today);
  await openPage(page, "Website", "News");
  await page.getByRole("link", { name: "New entry" }).first().click();
  await page.getByLabel("Title", { exact: true }).fill("The pond has frogs again");

  const planForSix = async () => {
    await page.getByRole("button", { name: "More" }).click();
    await page.getByRole("menuitem", { name: "Publish later" }).click();
    const plan = page.getByRole("dialog");
    await fillMoment(plan, "2030-07-02T06:00");
    await plan.getByRole("button", { name: "Publish: tomorrow, 06:00", exact: true }).click();
    await plan.waitFor({ state: "hidden" });
  };
  await planForSix();
  // It says what is missing, and where.
  await expect(page.getByText("2 things are missing")).toBeVisible();
  await expect(page.getByText("Please fill this in.")).toHaveCount(2);

  await page.setInputFiles("input[type=file] >> nth=0", {
    name: "frog.png",
    mimeType: "image/png",
    buffer: picture,
  });
  await page.getByLabel("What the picture shows").fill("A frog on a stone");
  await page.getByRole("textbox", { name: "Body" }).fill("Year 2 counted eleven of them.");
  await planForSix();
  await expect(page.getByText(/This goes online in English: tomorrow, 06:00/u)).toBeVisible();

  // French has the longer words, and nothing may be outside the screen, with wide letters neither.
  await page.evaluate(() => localStorage.setItem("pakshi.studio.language", "fr"));
  await page.reload();
  await page.addStyleTag({ content: "* { letter-spacing: 0.09em !important }" });
  await expect(page.getByRole("button", { name: "Publier", exact: true })).toBeInViewport({
    ratio: 1,
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(phone.width);

  await advanceTo(new Date("2030-07-02T04:59:00Z"));
  await settle();
  expect(await visit("/")).not.toContain("The pond has frogs again");
  await advanceTo(new Date("2030-07-02T05:00:00Z"));
  await settle();
  expect(await visit("/news/the-pond-has-frogs-again")).toContain("eleven of them");
}, 60_000);

it("confirms a booking on one of the days that the family offered", async () => {
  await staff.call("records.create", {
    collection: "visits",
    id: crypto.randomUUID(),
    values: {
      family: "The Okafors",
      email: "ada.okafor@example.com",
      children: 2,
      status: "Waiting",
      days: ["2021-03-01", "2021-03-04"].map((day) => ({ id: crypto.randomUUID(), day })),
    },
  });
  const page = await openStudio();
  await page
    .getByRole("main")
    .getByRole("link", { name: /School visits/u })
    .click();
  await expect(page.getByRole("radio", { name: /^Waiting/u })).toBeChecked();
  await page.getByRole("link", { name: "The Okafors" }).click();
  await page.getByRole("button", { name: "Confirm a day" }).click();
  const question = page.getByRole("dialog", { name: "Confirm a day" });
  await question.getByRole("button", { name: "Thu, 4 Mar 2021" }).click();
  await question.getByRole("button", { name: "Confirm a day" }).click();
  await expect(messagesOn(page).getByText("The Okafors are coming on 2021-03-04")).toBeVisible();
  await expect(page.getByLabel("Status")).toContainText("Confirmed");
  await expect(page.getByRole("button", { name: "Confirm a day" })).toBeHidden();
});

async function openFamilies() {
  await addPerson({ email: "ines@example.com", name: "Ines Moreau", phone: "+44 20 7946 0000" });
  await addPerson({ email: "tom@example.com", name: "Tom Baker" });
  return openStudio();
}

it("finds a family by name, gives them access and ends it", async () => {
  const page = await openFamilies();
  await openPage(page, "People");
  await expect(page.getByRole("link", { name: "Tom Baker" })).toBeVisible();
  await page.getByPlaceholder("Search by name").fill("moreau");
  await expect(page.getByRole("link", { name: "Tom Baker" })).toBeHidden();
  await page.getByRole("link", { name: "Ines Moreau" }).click();
  await expect(page.getByRole("link", { name: "+442079460000" })).toBeVisible();

  await page.getByRole("button", { name: "Give access" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox", { name: "Part of the website" }).click();
  await page.getByRole("option", { name: "After-school clubs" }).click();
  await dialog.getByRole("radio", { name: /^Everything in/u }).click();
  await dialog.getByRole("button", { name: "Give access" }).click();
  await expect(page.getByText("Everything in After-school clubs")).toBeVisible();
  await page.getByRole("button", { name: /^End access/u }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "End access" }).click();
  await expect(
    page.getByText("Nobody has given them access, and they haven't paid for any."),
  ).toBeVisible();
});

it("shows an absence on the family selected for it", async () => {
  const page = await openFamilies();
  await openPage(page, "Lists", "Absences");
  await page.getByRole("link", { name: "New entry" }).first().click();
  await page.getByRole("combobox", { name: /Belongs to/u }).fill("Ines");
  await page.getByRole("option", { name: /Ines Moreau/u }).click();
  await page.getByLabel("Child").fill("Léa");
  await page.getByRole("textbox", { name: "Day" }).fill("01/03/2027");
  await page.getByRole("button", { name: "Save" }).click();
  await page.getByRole("link", { name: "Ines Moreau" }).click();
  await expect(page.getByRole("link", { name: "+442079460000" })).toBeVisible();
  await expect(page.getByRole("link", { name: /Léa/u })).toBeVisible();
});

it("opens what somebody clicks while their search is still on its way", async () => {
  await addPerson({ email: "yusuf@example.com", name: "Yusuf Aydin", phone: "+44 20 7946 0001" });
  const page = await openStudio();
  await page.clock.install();
  await openPage(page, "People");
  const person = page.getByRole("link", { name: "Yusuf Aydin" });
  await expect(person).toBeVisible();
  const release = Promise.withResolvers<void>();
  await page.route("**/*", async (route) => {
    if (route.request().resourceType() !== "script") return route.continue();
    await release.promise;
    await route.continue();
  });
  await page.clock.pauseAt(Date.now() + 60_000);
  try {
    await page.getByPlaceholder("Search by name").fill("yusuf");
    const loading = page.waitForRequest((request) => request.resourceType() === "script");
    await person.click();
    await loading;
    await page.clock.runFor(1_000);
  } finally {
    release.resolve();
    await page.clock.resume();
  }
  await expect(page.getByRole("link", { name: "+442079460001" })).toBeVisible();
});

it("offers nobody new while Find can't ask for the people", async () => {
  const page = await openStudio();
  await page.route("**/staff/call", async (route) => {
    if (!route.request().postData()?.includes("find.everything")) return route.continue();
    const people = { label: "People", hasFailed: true, items: [] };
    return route.fulfill({ json: { ok: [people] } });
  });
  await page.getByRole("button", { name: /^Find/u }).click();
  await page.keyboard.type("Priya");
  await expect(page.getByText("Pakshi couldn't look in People.")).toBeVisible();
  await expect(page.getByRole("option", { name: "New person “Priya”" })).toHaveCount(0);

  await page.unrouteAll();
  await page.keyboard.type(" Patel");
  await expect(page.getByRole("option", { name: "New person “Priya Patel”" })).toBeVisible();
});

it("adds and invites a parent, and says which club they run", async () => {
  const clubId = await addClub();
  const page = await openStudio();
  await openPage(page, "People");
  await page.getByRole("link", { name: "New person" }).first().click();
  await page.getByRole("textbox", { name: "Email" }).fill("Noor.Haddad@example");
  await page.getByLabel("Name").fill("Noor Haddad");
  await page.getByRole("checkbox", { name: "Invite them by email" }).click();
  await page.getByRole("button", { name: "Add and invite" }).click();
  await expect(page.getByText("Write an email address, such as")).toBeVisible();
  await page.getByRole("textbox", { name: "Email" }).fill("Noor.Haddad@example.com");
  await page.getByRole("button", { name: "Add and invite" }).click();
  await expect(page.getByRole("heading", { name: "Noor Haddad" })).toBeVisible();

  // The person can't change this, and staff can.
  await page.getByRole("combobox", { name: /Runs the club/u }).fill("Pott");
  await page.getByRole("option", { name: "Pottery" }).first().click();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(messagesOn(page).getByText("Saved", { exact: true })).toBeVisible();

  const { items } = await staff.call("accounts.list", { search: "noor", cursor: null });
  const person = await staff.call("accounts.open", { id: items[0]?.id ?? "" });
  expect(person.values).toMatchObject({ clubId });
  await settle();
  const invitation = (await emails()).find(({ to }) => to === "noor.haddad@example.com");
  const link = /http\S+/u.exec(invitation?.text ?? "")?.[0] ?? "";
  expect(await visit(new URL(link).pathname)).toContain("Email");
});

it("focuses a refused notification address and keeps the visitor's message", async () => {
  const page = await openStudio(phone);
  await page.goto(new URL("/studio/records/enquiries/settings", page.url()).href);
  const message = page.getByRole("textbox", { name: "What the visitor reads (English)" });
  await message.fill("We will confirm the date tomorrow.");
  await page.getByRole("radio", { name: "Certain addresses" }).click();
  const addresses = page.getByRole("textbox", { name: "Addresses" });
  await addresses.fill("office");
  const publish = page.getByRole("button", { name: "Publish", exact: true });
  await publish.click();
  await expect(addresses).toBeFocused();
  await expect(addresses).toHaveAttribute("aria-invalid", "true");

  await addresses.fill("office@millstreet.example");
  await publish.click();
  await expect(publish).toBeHidden();
  await page.reload();
  await expect(addresses).toHaveValue("office@millstreet.example");
  await expect(message).toHaveValue("We will confirm the date tomorrow.");
});

it("answers a message with the person's own email program", async () => {
  await sendEnquiry({
    name: "Hannah Weiss",
    email: "hannah.weiss@example.com",
    message: "Is there a place in the pottery club?",
  });
  const page = await openStudio();
  // The newest answers are among what happened lately, and open beside their table.
  await page.getByRole("main").getByRole("link", { name: "Hannah Weiss" }).click();
  const panel = page.getByRole("dialog", { name: "Hannah Weiss" });
  await expect(panel.getByText("Is there a place in the pottery club?")).toBeVisible();
  await expect(panel.getByRole("link", { name: "Answer by email" })).toHaveAttribute(
    "href",
    /^mailto:hannah\.weiss%40example\.com\?/u,
  );
  await panel.getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("table", { name: "Enquiries" })).toContainText("pottery club");
});

/** Opens it from a list. The list has a "More" too, so this waits for the page of the entry. */
async function openRepeating(page: Page, name: string) {
  await page.getByRole("link", { name }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Repeat every week" }).click();
  return page.getByRole("dialog");
}

/** Takes a day such as "10/05/2027". */
async function fillUntil(dialog: Locator, until: string) {
  await dialog.getByRole("textbox", { name: "Until" }).fill(until);
  await dialog.getByRole("textbox", { name: "Until" }).press("Tab");
}

it("repeats an absence every week, without the day that somebody leaves out", async () => {
  await addPerson({ email: "marc@example.com", name: "Marc Petit" });
  const { items: people } = await staff.call("accounts.list", { search: "marc", cursor: null });
  const accountId = people[0]?.id ?? "";
  const id = crypto.randomUUID();
  const born = "2019-02-11";
  const values = { accountId, child: "Noé", born, day: "2027-05-03", reason: "Swimming" };
  await staff.call("records.create", { collection: "absences", id, values });
  const page = await openStudio();
  await openPage(page, "Lists", "Absences");
  const dialog = await openRepeating(page, "Noé");
  await dialog.getByRole("radio", { name: "Day" }).click();
  await fillUntil(dialog, "31/05/2027");
  await dialog.getByRole("checkbox", { name: /17 May/u }).click();
  await dialog.getByRole("button", { name: "Add 3" }).click();
  await expect(messagesOn(page).getByText("3 are added")).toBeVisible();
  const { items } = await staff.call("records.list", {
    collection: "absences",
    show: "all",
    search: null,
    where: { child: "Noé" },
    orderBy: [["day", "asc"]],
    limit: 10,
    cursor: null,
  });
  expect(items.map((one) => one.values["day"])).toEqual([
    "2027-05-03",
    "2027-05-10",
    "2027-05-24",
    "2027-05-31",
  ]);
  expect(items.every(({ values: own }) => own["born"] === born)).toBe(true);
  expect(items.every(({ account }) => account?.id === accountId)).toBe(true);
});

it("says why a week can't be added when a rule allows only one of something", async () => {
  await addPerson({ email: "lena@example.com", name: "Lena Koch" });
  const { items: people } = await staff.call("accounts.list", { search: "lena", cursor: null });
  const values = { accountId: people[0]?.id ?? "", child: "Ida", day: "2027-05-03", note: "A-12" };
  const absence = { collection: "absences", id: crypto.randomUUID() };
  await staff.call("records.create", { ...absence, values });
  const page = await openStudio();
  await openPage(page, "Lists", "Absences");
  const dialog = await openRepeating(page, "Ida");
  await fillUntil(dialog, "10/05/2027");
  await dialog.getByRole("button", { name: "Add 1" }).click();
  await expect(dialog.getByRole("alert")).toContainText(
    'There is one with the same "Number of the doctor\'s note" already',
  );
  await expect(messagesOn(page).getByText("1 is added")).toBeHidden();
  const { items } = await staff.call("records.list", {
    collection: "absences",
    show: "all",
    search: null,
    where: {},
    orderBy: [],
    limit: 10,
    cursor: null,
  });
  expect(items).toMatchObject([{ id: absence.id, values: { day: "2027-05-03", note: "A-12" } }]);
});

async function interruptCopy(language: string, when: "before save" | "after save") {
  const id = await addFair();
  const page = await openStudio();
  await page.goto(new URL(`/studio/content/articles/${id}`, page.url()).href);
  await page.route("**/staff/call", async (route) => {
    const body = route.request().postData();
    if (!body?.includes('"content.save_draft"') || !body.includes(`"language":"${language}"`))
      return route.fallback();
    if (when === "after save") await route.fetch();
    return route.abort();
  });
  await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Duplicate" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Try again" })).toBeVisible();
  await page.unrouteAll();
  return { page, dialog };
}

async function onlyCopy() {
  const { items } = await staff.call("content.list", {
    collection: "articles",
    language: "en-GB",
    show: "all",
    search: "",
    where: {},
    orderBy: [],
    limit: 10,
    cursor: null,
  });
  expect(
    items.map((item) => item.published.length).toSorted((left, right) => left - right),
  ).toEqual([0, 2]);
  const copy = items.find((item) => !item.published.length);
  if (!copy) throw new Error("Expected an unpublished copy.");
  return { collection: "articles", id: copy.id };
}

it("finishes one translated draft after an interruption and a lost reply", async () => {
  const { page, dialog } = await interruptCopy("fr", "before save");
  const copy = await onlyCopy();
  const { languages } = await staff.call("content.open", copy);
  expect(languages[0]?.values["title"]).toBe("Spring fair");
  expect(languages[1]?.values["title"]).toBeNull();

  await page.route("**/staff/call", async (route) => {
    if (!route.request().postData()?.includes('"content.save_draft"')) return route.fallback();
    await route.fetch();
    return route.abort();
  });
  const retry = dialog.getByRole("button", { name: "Try again" });
  await retry.click();
  await expect(retry).toBeEnabled();
  await page.unrouteAll();
  const saved = await staff.call("content.open", copy);
  expect(saved.languages[1]?.values["title"]).toBe("Fête du printemps");
  await retry.click();
  await expect(page).toHaveURL(new RegExp(copy.id, "u"));
  expect(await onlyCopy()).toEqual(copy);
  const opened = await staff.call("content.open", copy);
  expect(opened.state?.revision).toBe(saved.state?.revision);
  expect(opened.languages.map(({ values }) => values["title"])).toEqual([
    "Spring fair",
    "Fête du printemps",
  ]);
});

it("offers to open the copy when a colleague translated it after a lost first reply", async () => {
  const { page, dialog } = await interruptCopy("en-GB", "after save");
  const copy = await onlyCopy();
  const { state } = await staff.call("content.open", copy);
  await staff.call("content.save_draft", {
    ...copy,
    language: "fr",
    values: { title: "La fête de l'école" },
    seo: null,
    revision: state?.revision ?? null,
  });
  await dialog.getByRole("button", { name: "Try again" }).click();
  await expect(dialog).toContainText("The copy has changed");
  await dialog.getByRole("button", { name: "Open copy" }).click();
  await expect(page).toHaveURL(new RegExp(copy.id, "u"));
  expect(await onlyCopy()).toEqual(copy);
  const { languages } = await staff.call("content.open", copy);
  expect(languages[1]?.values["title"]).toBe("La fête de l'école");
});

it("repeats an event on the website once, also when the first answer never comes", async () => {
  await addFair();
  const page = await openStudio();
  let isDown = true;
  await page.route("**/staff/call", async (route) => {
    if (!isDown || !route.request().postData()?.includes('"content.repeat"'))
      return route.fallback();
    await route.fetch();
    return route.abort();
  });
  await openPage(page, "Website", "News");
  const dialog = await openRepeating(page, "Spring fair");
  await fillUntil(dialog, "08/05/2027");
  await dialog.getByRole("button", { name: "Add 1" }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  isDown = false;
  await dialog.getByRole("button", { name: "Add 1" }).click();
  await expect(messagesOn(page).getByText("1 is added")).toBeVisible();
  const { items } = await staff.call("content.list", {
    collection: "articles",
    language: "en-GB",
    show: "all",
    search: "Spring fair",
    where: {},
    orderBy: [["eventDate", "asc"]],
    limit: 10,
    cursor: null,
  });
  expect(items.map(({ values, published }) => [values["eventDate"], published.length])).toEqual([
    ["2027-05-01", 2],
    ["2027-05-08", 2],
  ]);
});

it("opens the field of what somebody presses on the page, and puts a change back", async () => {
  await addFair();
  const page = await openStudio({ width: 1440, height: 900 });
  await openPage(page, "Website", "News");
  await page.getByRole("link", { name: "Spring fair" }).first().click();
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  // Playwright finds no place to click in a frame that is made smaller.
  await page.getByRole("button", { name: "As on a phone" }).click();
  await page.frameLocator("iframe").getByRole("heading", { name: "Spring fair" }).click();
  const title = page.getByRole("textbox", { name: "Title" });
  await expect(title).toBeFocused();
  await title.fill("Summer fair");
  await page.getByRole("button", { name: "1 change" }).click();
  const changes = page.getByRole("dialog", { name: "Changed since it went online" });
  await expect(changes).toContainText("Summer fair");
  await changes.getByRole("button", { name: /^Put back/u }).click();
  await changes.getByRole("button", { name: "Close" }).click();
  await expect(title).toHaveValue("Spring fair");
});

it("lets a writer ask for a review, and puts it online after it came back once", async () => {
  const id = await addFair();
  const { url } = await staff.call("staff.invite", {
    email: "wendy@millstreet.example",
    role: "writer",
  });
  const writer = await openBrowser();
  await writer.goto(url);
  await writer.getByLabel("Your name").fill("Wendy");
  await writer.getByLabel("Choose a password").fill("frogs in the pond");
  await writer.getByRole("button", { name: "Get started" }).click();
  const write = async (title: string) => {
    await writer.getByRole("textbox", { name: "Title" }).fill(title);
    await writer.getByRole("button", { name: "Ask for a review" }).click();
    await writer.getByRole("dialog").getByRole("button", { name: "Ask for a review" }).click();
    await expect(writer.getByText("This waits for somebody who may publish it")).toBeVisible();
  };
  await openPage(writer, "Website", "News");
  await writer.locator(`a[href$="${id}"]`).click();
  await expect(writer.getByRole("button", { name: "Publish" })).toHaveCount(0);
  await write("Winter fair");

  const owner = await openStudio();
  await owner.getByRole("main").getByRole("link", { name: "Winter fair" }).first().click();
  await expect(owner.getByText("Wendy asks for a review")).toBeVisible();
  await owner.getByRole("button", { name: "Send back" }).click();
  await owner.getByLabel("What should change?").fill("Say that it is indoors.");
  await owner.getByRole("dialog").getByRole("button", { name: "Send back" }).click();
  await expect(messagesOn(owner).getByText("Wendy reads your note now")).toBeVisible();

  await openPage(writer, "Home");
  await writer.getByRole("main").getByRole("link", { name: "Winter fair" }).first().click();
  await expect(writer.getByText("Say that it is indoors.")).toBeVisible();
  await write("Winter fair in the hall");
  expect(await visit("/")).toContain("Spring fair");
  expect(await visit("/")).not.toContain("Winter fair");

  await openPage(owner, "Home");
  await owner
    .getByRole("main")
    .getByRole("link", { name: "Winter fair in the hall" })
    .first()
    .click();
  await owner.getByRole("button", { name: "Publish" }).click();
  await owner.getByRole("dialog").getByRole("button", { name: "Publish" }).click();
  await expect(messagesOn(owner).getByText("It's online")).toBeVisible();
  const { state } = await staff.call("content.open", { collection: "articles", id });
  expect(state).toMatchObject({ review: null, changed: [] });
  expect(await visit("/")).toContain("Winter fair in the hall");
});

it("keeps a table from a word processor in one piece, also with a list in a cell", async () => {
  const id = await addFair();
  const page = await openStudio();
  await openPage(page, "Website", "News");
  await page.locator(`a[href$="${id}"]`).click();
  const body = page.getByRole("textbox", { name: "Body" });
  await body.click();
  await page.keyboard.press("ControlOrMeta+a");
  await body.evaluate((element) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData(
      "text/html",
      `<table><tr><td><p>Class</p></td><td><b>Price</b></td></tr>
        <tr><td><p>Vocal</p><ul><li>beginners</li><li>choir</li></ul></td><td>£40</td></tr></table>`,
    );
    const paste = { clipboardData, bubbles: true, cancelable: true };
    element.dispatchEvent(new ClipboardEvent("paste", paste));
  });
  await expect(body.getByRole("table")).toHaveCount(1);
  await expect(body.getByRole("row").last().getByRole("cell")).toHaveText([
    "Vocalbeginnerschoir",
    "£40",
  ]);
});

it("links a text and a button to a page of the website", async () => {
  await addGuide("School parking");
  const id = await addFair();
  const page = await openStudio();
  await openPage(page, "Website", "News");
  await page.locator(`a[href$="${id}"]`).click();
  await page.getByRole("textbox", { name: "Body" }).click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.getByRole("button", { name: "Link", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox", { name: "Page" }).fill("parking");
  await page.getByRole("option", { name: "School parking" }).click();
  await dialog.getByRole("button", { name: "Set the link" }).click();
  const next = page.getByRole("group", { name: "Read next" });
  await next.getByRole("combobox", { name: "Page" }).fill("parking");
  await page.getByRole("option", { name: "School parking" }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Publish" }).click();
  await expect(messagesOn(page).getByText("It's online")).toBeVisible();
  const visitor = await openBrowser();
  await visitor.goto(siteUrl("/news/spring-fair"));
  const article = visitor.getByRole("article");
  await expect(article.getByRole("link")).toHaveText(["Come and see us.", "Read next"]);
  for (const link of await article.getByRole("link").all()) {
    await expect(link).toHaveAttribute("href", /\/guides\/school-parking$/u);
  }
});

it("hides booking after removing the last club and shows the waitlist after clearing the days", async () => {
  const guide = { collection: "guides", id: crypto.randomUUID() };
  await staff.call("content.save_draft", {
    ...guide,
    revision: null,
    seo: null,
    language: "en-GB",
    values: {
      title: "Weekend workshops",
      days: ["Saturday"],
      clubIds: [await addClub()],
      booking: "Book now",
      waitlist: "Join the waiting list",
    },
  });
  const page = await openStudio();
  await openPage(page, "Website", "Guides for families");
  await page.getByRole("link", { name: "Weekend workshops" }).click();
  const booking = page.getByLabel("Booking", { exact: true });
  const waitlist = page.getByLabel("Waitlist", { exact: true });
  await expect(booking).toHaveValue("Book now");
  await page.getByRole("button", { name: "Remove Pottery" }).click();
  await expect(booking).toBeHidden();
  await expect(waitlist).toBeHidden();

  await page.getByRole("checkbox", { name: "Saturday" }).press("Space");
  await expect(waitlist).toHaveValue("Join the waiting list");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  const { languages } = await staff.call("content.open", guide);
  expect(languages[0]?.values).toMatchObject({ days: null, clubIds: null });
});

it("moves the pages below a page along with it", async () => {
  const top = await addGuide("Starting school");
  await addGuide("What to bring", top);
  expect(await visit("/guides/starting-school/what-to-bring")).toContain("What to bring");
  const page = await openStudio();
  await openPage(page, "Website", "Guides for families");
  await page.getByRole("link", { name: "Starting school" }).click();
  await page.getByRole("textbox", { name: "Web address" }).fill("first-day");
  await expect(page.getByText("1 page below this one moves along.")).toBeVisible();
  await page.getByRole("button", { name: "Publish" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Publish" }).click();
  await expect(messagesOn(page).getByText("It's online")).toBeVisible();
  expect(await visit("/guides/first-day/what-to-bring")).toContain("What to bring");
});

it("shows a number of the site on the first page, and leads to what it counts", async () => {
  const visit = { email: "a@example.com", children: 1, days: [{ day: "2027-05-03" }] };
  const create = (family: string, status: string) =>
    staff.call("records.create", {
      collection: "visits",
      id: crypto.randomUUID(),
      values: { ...visit, family, status },
    });
  await create("Adeyemi", "Waiting");
  await create("Bianchi", "Declined");
  const page = await openStudio();
  await page.getByRole("link", { name: "Visits without a day" }).click();
  await expect(page.getByRole("link", { name: "Adeyemi" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Bianchi" })).toHaveCount(0);
});

it("begins something from the search, with only the keyboard", async () => {
  const page = await openStudio();
  await expect(page.getByRole("button", { name: /^Find/u })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("visits new");
  await expect(page.getByRole("option")).toHaveText(["New in School visits"]);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "New in School visits" })).toBeVisible();

  const family = page.getByRole("textbox", { name: "Family" });
  await family.fill("Adeyemi");
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("visits new");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Leave" }).click();
  await expect(family).toHaveValue("");

  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("school");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "School visits", exact: true })).toBeVisible();

  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("invite");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog").getByRole("textbox", { name: "Email" })).toBeVisible();
});

it("leads from what isn't translated to the first field that needs it, beside the original", async () => {
  await addJumper("Hat for the summer", 1);
  const page = await openStudio();
  await openPage(page, "Website", "Translations");
  await expect(page.getByRole("link", { name: "French" })).toHaveAttribute("aria-current", "page");
  const products = page.getByRole("list", { name: "Products" });
  await products.getByRole("link", { name: "Hat for the summer" }).press("Enter");
  await expect(page.getByRole("button", { name: /^French/u, pressed: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Hat for the summer" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Name" })).toBeFocused();
  await page.keyboard.type("Chapeau");
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Publish" }).click();
  await expect(messagesOn(page).getByText("It's published")).toBeVisible();
  await openPage(page, "Website", "Translations");
  await expect(page.getByRole("heading", { name: "Translations" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Hat for the summer" })).toHaveCount(0);
});

it("asks before another language's planned text gives way to the draft of today", async () => {
  const entry = { collection: "articles", id: await addFair() };
  const write = async (title: string) => {
    const { state } = await staff.call("content.open", entry);
    return staff.call("content.save_draft", {
      ...entry,
      language: "en-GB",
      values: { title },
      seo: null,
      revision: state?.revision ?? null,
    });
  };
  const { revision } = await write("Approved title");
  const at = Date.UTC(2035, 5, 1, 9);
  await staff.call("content.schedule", { ...entry, languages: ["en-GB"], at, revision });
  await write("Title that nobody approved");

  const page = await openStudio();
  await page.goto(
    new URL(`/studio/content/articles/${entry.id}/history?language=fr`, page.url()).href,
  );
  await page.getByRole("button", { name: "Schedule…" }).click();
  const question = page.getByRole("dialog");
  await expect(question).toContainText(/English is planned for .*2035/u);
  await expect(question).toContainText("The draft as it is now goes online");
  const confirm = question.getByRole("button", { name: /^Publish: /u });
  await confirm.click();
  await expect(question).toContainText("Agree to this first");
  expect((await staff.call("content.open", entry)).state?.scheduled).toMatchObject({ isOld: true });

  await question.getByRole("checkbox", { name: "Replace the plan for English" }).click();
  await confirm.click();
  await expect(messagesOn(page).getByText(/It goes online: .*2035/u)).toBeVisible();
  expect((await staff.call("content.open", entry)).state?.scheduled).toMatchObject({
    languages: ["en-GB", "fr"],
    isOld: false,
  });
});

it("leads from all content to a correction that waits in one language, and publishes it there", async () => {
  const entry = { collection: "articles", id: await addFair() };
  const { state } = await staff.call("content.open", entry);
  await staff.call("content.save_draft", {
    ...entry,
    language: "fr",
    values: { title: "Fête du printemps, sous la pluie" },
    seo: null,
    revision: state?.revision ?? null,
  });
  const page = await openStudio();
  await openPage(page, "Website", "All content");
  const waiting = page.getByRole("list", { name: "Not online yet" }).getByRole("listitem");
  await expect(waiting.filter({ has: page.locator(`a[href*="${entry.id}"]`) })).toContainText(
    "News. French.",
  );
  await page.getByRole("main").getByRole("link", { name: "Translations" }).click();
  await page
    .getByRole("list", { name: "Changes to publish" })
    .getByRole("link", { name: "Fête du printemps, sous la pluie" })
    .press("Enter");
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Publish in French" }).click();
  await expect(messagesOn(page).getByText("It's online")).toBeVisible();
  await page.getByRole("main").getByRole("link", { name: "Translations" }).click();
  await expect(page.getByRole("heading", { name: "Translations" })).toBeVisible();
  await expect(page.getByRole("link", { name: /sous la pluie/u })).toHaveCount(0);
  const { state: after } = await staff.call("content.open", entry);
  expect(after?.changed).toEqual([]);
});

it("publishes a colleague's change only after somebody has looked at it", async () => {
  const id = await addFair();
  const page = await openStudio();
  await openPage(page, "Website", "News");
  await page.locator(`a[href$="${id}"]`).click();
  await page.getByRole("textbox", { name: "Title" }).fill("Summer fair");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();

  // The words stay the same, and the link leads somewhere else.
  const entry = { collection: "articles", id };
  const { state, languages } = await staff.call("content.open", entry);
  const link = { type: "link", attrs: { href: "https://elsewhere.example" } };
  const text = { type: "text", text: "Pay for your stall here.", marks: [link] };
  const document = { type: "doc", content: [{ type: "paragraph", content: [text] }] };
  await staff.call("content.save_draft", {
    ...entry,
    language: "en-GB",
    values: { body: { $text: { document, plain: "" } } },
    seo: null,
    revision: state?.revision ?? null,
  });
  expect(languages[0]?.values).toMatchObject({ title: "Summer fair" });

  const publish = page.getByRole("button", { name: "Publish", exact: true });
  const question = page.getByRole("dialog", { name: /^Publish “Summer fair”/u });
  await publish.click();
  await question.getByRole("button", { name: "Publish" }).click();
  await expect(question.getByText("has changed this since you opened it")).toBeVisible();
  await question.getByRole("button", { name: "See what changed" }).click();
  const changes = page.getByRole("dialog", { name: /^What .+ changed$/u });
  await expect(changes).toContainText("(https://elsewhere.example)");
  await expect(changes).not.toContainText("Summer fair");
  await changes.getByRole("button", { name: "Close" }).click();
  await publish.click();
  await question.getByRole("button", { name: "Publish" }).click();
  await expect(messagesOn(page).getByText("It's online")).toBeVisible();
});

it("tells the scheduled translation from the live one and the draft, and restores the live one", async () => {
  const entry = { collection: "articles", id: await addFair() };
  const write = async (title: string) => {
    const { state } = await staff.call("content.open", entry);
    const revision = state?.revision ?? null;
    const values = { title };
    return staff.call("content.save_draft", {
      ...entry,
      language: "fr",
      values,
      seo: null,
      revision,
    });
  };
  const { revision } = await write("Fête de demain");
  // Later than any test here moves the clock.
  const at = Date.UTC(2035, 5, 1, 9);
  await staff.call("content.schedule", { ...entry, languages: ["fr"], at, revision });
  await write("Fête sans date");

  const page = await openStudio();
  await openPage(page, "Website", "News");
  await expect(page.getByRole("heading", { level: 1, name: "News" })).toBeVisible();
  await page.locator(`a[href$="${entry.id}"]`).click();
  await page.getByRole("button", { name: /^French/u }).click();
  await page.getByRole("link", { name: "History" }).click();
  const versions = page.getByRole("list", { name: "All versions" });
  const text = page.getByRole("region", { name: /^(?:Draft|Scheduled|Version)/u });
  await expect(versions.getByRole("listitem")).toContainText([
    /^Draft.*Changes not online$/u,
    /^Scheduled.*2035/u,
    /^Version 1.*Online now$/u,
  ]);
  await expect(text).toContainText("Fête sans date");
  await versions.getByRole("link", { name: "Scheduled" }).press("Enter");
  await expect(text).toContainText("Fête de demain");
  await expect(text).not.toContainText("Fête sans date");

  await versions.getByRole("link", { name: "Version 1" }).press("Enter");
  await text.getByRole("button", { name: "Restore all languages" }).press("Enter");
  await expect(messagesOn(page).getByText("It's the draft now, and visitors")).toBeVisible();
  const { state, languages } = await staff.call("content.open", entry);
  expect(languages[1]?.values).toMatchObject({ title: "Fête du printemps" });
  expect(state).toMatchObject({ changed: [], scheduled: { languages: ["fr"], isOld: true } });
});

it("replaces a picture wherever the website shows it, and goes back to the search", async () => {
  const id = await addFair();
  const page = await openStudio();
  await openPage(page, "Website", "Pictures and files");
  const files = page.getByRole("list", { name: "Pictures and files" });
  const pictureLink = files.getByRole("link", { name: "fair.png" });
  await expect(pictureLink).toBeVisible();
  const release = Promise.withResolvers<void>();
  await page.route("**/staff/call", async (route) => {
    if (route.request().postData()?.includes('"media.list"')) await release.promise;
    await route.continue();
  });
  try {
    await page.getByRole("searchbox").fill("fair");
    await expect(page).toHaveURL(/q=fair/u);
    await expect(files).toHaveAttribute("aria-busy", "true");
    await pictureLink.click();
    await expect(page.getByRole("link", { name: "Spring fair" })).toBeVisible();
  } finally {
    release.resolve();
  }
  await page.getByRole("button", { name: "Replace everywhere" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("listitem").filter({ hasText: "Spring fair" })).toContainText(
    "Online",
  );
  await dialog.locator("input[type=file]").setInputFiles({
    name: "tent.png",
    mimeType: "image/png",
    buffer: picture,
  });
  await dialog.getByRole("button", { name: /^Replace it on/u }).click();
  await expect(page.getByRole("heading", { level: 1, name: "tent.png" })).toBeVisible();
  const after = await staff.call("content.open", { collection: "articles", id });
  expect(JSON.stringify(after.languages[0]?.values["photo"])).toContain("tent.png");
  await page.getByRole("main").getByRole("link", { name: "Pictures and files" }).click();
  await expect(page.getByRole("searchbox")).toHaveValue("fair");
});

it("puts a removed menu entry back without losing what changed since", async () => {
  await staff.call("menus.save", {
    name: "main",
    revision: null,
    entries: ["Home", "Visit us", "Clubs", "Contact"].map((label) => ({
      id: label.toLowerCase().replace(" ", "-"),
      label: { "en-GB": label },
      to: { address: { "en-GB": "/visit" } },
      items: [],
    })),
  });
  const page = await openStudio();
  await openPage(page, "Website", "Menus");
  const act = async (entry: string, action: string) => {
    await page.getByRole("button", { name: `Actions for “${entry}”` }).click();
    await page.getByRole("menuitem", { name: action }).click();
  };
  await act("Visit us", "Take out");
  await act("Contact", "Move below “Clubs”");
  await messagesOn(page).getByRole("button", { name: "Undo" }).first().click();
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(messagesOn(page).getByText("The menu is online")).toBeVisible();
  const { menus } = await staff.call("menus.list", {});
  const main = menus.find(({ name }) => name === "main");
  expect(main?.entries.map(({ id, items }) => [id, items.map((item) => item.id)])).toEqual([
    ["home", []],
    ["visit-us", []],
    ["clubs", ["contact"]],
  ]);
});

it("keeps one of each menu entry when somebody discards a removal and then undoes it", async () => {
  const link = (id: string) => ({
    id,
    label: { "en-GB": id },
    to: { address: { "en-GB": "/visit" } },
  });
  await staff.call("menus.save", {
    name: "main",
    revision: null,
    entries: [
      { ...link("Clubs"), items: [link("Pottery")] },
      { ...link("Contact"), items: [] },
    ],
  });
  const page = await openStudio();
  await openPage(page, "Website", "Menus");
  for (const name of ["Pottery", "Clubs"]) {
    const entry = page.getByRole("button", { name: `Actions for “${name}”` });
    await entry.click();
    await page.getByRole("menuitem", { name: "Take out" }).click();
    await expect(entry).toHaveCount(0);
    await page.getByRole("button", { name: "Discard" }).click();
    await expect(entry).toHaveCount(1);
    await messagesOn(page).getByRole("button", { name: "Undo" }).first().click();
    await expect(messagesOn(page).getByRole("button", { name: "Undo" })).toHaveCount(0);
    await expect(entry).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Publish" })).toHaveCount(0);
  }
});

it("puts a page into the menu of the website, below another entry", async () => {
  await addFair();
  const page = await openStudio();
  await openPage(page, "Website", "Menus");
  await page.getByRole("button", { name: "Add an entry" }).click();
  const form = page.getByRole("dialog");
  await form.getByRole("combobox", { name: "Page" }).click();
  await page
    .getByRole("option", { name: /^Spring fair/u })
    .first()
    .click();
  await form.getByRole("button", { name: "Add" }).click();
  await page.getByRole("button", { name: "Actions for “Spring fair”" }).click();
  await page.getByRole("menuitem", { name: "Move below “Visit us”" }).click();
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(messagesOn(page).getByText("The menu is online")).toBeVisible();
  const visitor = await openBrowser();
  await visitor.goto(siteUrl("/"));
  const menu = visitor.getByRole("navigation", { name: "Main" });
  const visits = menu
    .getByRole("listitem")
    .filter({ has: visitor.getByRole("link", { name: "Visit us" }) });
  await expect(visits.getByRole("list").getByRole("link", { name: "Spring fair" })).toHaveAttribute(
    "href",
    /\/news\/spring-fair$/u,
  );

  await page.getByRole("combobox", { name: "As visitors see it in" }).click();
  await page.getByRole("option", { name: "French" }).click();
  await expect(page.getByText("Fête du printemps", { exact: true })).toBeVisible();
  await expect(page.getByText("Nous rendre visite", { exact: true })).toBeVisible();
});

it("makes a role for a weekend, and invites a colleague to it", async () => {
  const owner = await openStudio();
  await openPage(owner, "Settings");
  await owner.getByRole("link", { name: "Roles", exact: true }).click();
  await owner.getByRole("link", { name: "New role" }).click();
  await owner.getByRole("button", { name: "Helper" }).click();
  await owner.getByLabel("Name").fill("Weekend help");
  await owner.getByRole("checkbox", { name: "Change Absences" }).click();
  await expect(owner.getByRole("list", { name: "What Weekend help sees" })).toContainText(
    "Absences",
  );
  await owner.getByRole("button", { name: "Save" }).click();
  await expect(owner.getByRole("link", { name: "Weekend help" })).toBeVisible();

  await openPage(owner, "Settings");
  await owner.getByRole("link", { name: "Team", exact: true }).click();
  await owner.getByRole("button", { name: "Invite someone" }).click();
  await owner.getByLabel("Their email address").fill("sam@millstreet.example");
  await owner.getByRole("radio", { name: /^Weekend help/u }).click();
  await owner.getByRole("button", { name: "Invite", exact: true }).click();
  await expect(messagesOn(owner).getByText(/on its way to sam@millstreet\.example/u)).toBeVisible();
  await owner.setViewportSize({ width: 320, height: 740 });
  const pending = owner.getByRole("row").filter({ hasText: "sam@millstreet.example" });
  await expect(pending.getByText(/The link works until/u)).toBeInViewport({ ratio: 1 });

  await settle();
  const invitation = (await emails()).find(({ to }) => to === "sam@millstreet.example");
  const page = await openBrowser(phone);
  await page.goto(/http\S+/u.exec(invitation?.text ?? "")?.[0] ?? "");
  await expect(page.getByRole("heading", { name: "Welcome" })).toBeVisible();
  await expect(page.getByText("Mill Street School")).toBeVisible();
  // A reload keeps the invitation open.
  await page.reload();
  await page.getByLabel("Your name").fill("Sam Brennan");
  await page.getByLabel("Choose a password").fill("frogs in the pond");
  await page.getByRole("button", { name: "Get started" }).click();
  await page.getByRole("button", { name: "Menu" }).click();
  for (const shown of ["School visits", "Absences"])
    await expect(page.getByRole("link", { name: shown }).last()).toBeVisible();
  for (const hidden of ["Club places", "Website", "Products", "Payments", "Settings"])
    await expect(page.getByRole("link", { name: hidden, exact: true })).toHaveCount(0);
});

async function addVisits(
  names: readonly string[],
  values: { readonly note?: string; readonly status?: string } = {},
) {
  const ids = names.map(() => crypto.randomUUID());
  for (const [at, family] of names.entries())
    await staff.call("records.create", {
      collection: "visits",
      id: ids[at] ?? "",
      values: {
        family,
        email: `family${at}@example.com`,
        children: 1,
        days: [{ id: crypto.randomUUID(), day: "2027-03-01" }],
        ...values,
      },
    });
  return ids;
}

it("returns to the confirmed visit on the board after leaving the Waiting table", async () => {
  await addVisits(["The Reed family"]);
  await addVisits(["The Silva family"], { status: "Confirmed" });
  const page = await openStudio();
  await openPage(page, "School visits");
  await expect(page.getByRole("radio", { name: /^Waiting/u })).toBeChecked();
  await expect(page.getByRole("link", { name: "The Reed family" })).toBeVisible();
  await page.getByRole("combobox", { name: "Show as" }).click();
  await page.getByRole("option", { name: "Board" }).click();
  const card = page
    .getByRole("list", { name: "Confirmed" })
    .getByRole("link", { name: /The Silva family/u });
  await card.click();
  await page.getByRole("main").getByRole("link", { name: "School visits", exact: true }).click();
  await expect(card).toBeVisible();
});

it("deletes a whole list, goes on after the window closed, and names the one that stays", async () => {
  const names = Array.from({ length: 30 }, (_, at) => `Class outing ${at + 1}`);
  const [used = ""] = await addVisits([...names, "Weekend tour"]);
  await staff.call("records.create", {
    collection: "clubPlaces",
    id: crypto.randomUUID(),
    values: { child: "Noah", clubId: await addClub(), visitId: used },
  });
  const page = await openStudio();
  await openPage(page, "School visits");
  await page.getByRole("searchbox", { name: /^Search/u }).fill("outing");
  await expect(page.getByText("30", { exact: true })).toBeVisible();
  await page.getByRole("checkbox", { name: "Select all on this page" }).click();
  await page.getByRole("button", { name: "Delete" }).click();
  // The Runtime finishes a batch but the window loses its reply.
  await page.route("**/staff/call", async (route) => {
    const { call, many }: { call: string; many?: ManyAsked } = route.request().postDataJSON();
    if (call !== "records.delete" || many?.selection !== null) return route.continue();
    await route.fetch();
    await route.abort();
  });
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete 30" }).click();
  await expect(page.getByRole("button", { name: "Go on" })).toBeVisible();
  await page.unrouteAll();
  const list = page.url();
  const next = await page.context().newPage();
  await page.close();

  await next.goto(list);
  await expect(
    next.getByText("“Delete” for 30 in School visits has stopped", { exact: true }),
  ).toBeVisible();
  await next.getByRole("button", { name: "Go on" }).click();
  const outcome = next
    .getByRole("region", { name: "“Delete” for 30 in School visits" })
    .getByRole("alert");
  await expect(outcome).toContainText("29 are deleted. 1 stayed as it was.");
  await expect(outcome).toContainText("Class outing 1: “Noah” in Club places still needs this.");
  await expect(next.getByRole("table").getByRole("link", { name: /^Class outing/u })).toHaveText([
    "Class outing 1",
  ]);
});

it("deletes the whole list that somebody saw, and nothing that came in since", async () => {
  const tours = Array.from({ length: 52 }, (_, at) => `Harvest tour ${at + 1}`);
  await addVisits([...tours, "Weekend tour"]);
  const page = await openStudio();
  await page.clock.install();
  await page.reload();
  await openPage(page, "School visits");
  await page.getByRole("searchbox", { name: /^Search/u }).fill("Harvest");
  await expect(page.getByText("50 of 52", { exact: true })).toBeVisible();
  await page.getByRole("checkbox", { name: "Select all on this page" }).click();
  await page.getByRole("button", { name: "Select all 52" }).click();
  await page.getByRole("button", { name: "Delete" }).click();

  // The list reads itself again behind the question.
  await addVisits(["Harvest tour of a new family"]);
  await page.clock.fastForward(15_000);
  await page.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true })),
  );
  await expect(page.getByText("Harvest tour of a new family")).toBeVisible();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete 52" }).click();
  await expect(page.getByText("52 are deleted.").last()).toBeVisible();
  await expect(page.getByText(/^1 new one came in meanwhile/u)).toBeVisible();
  await expect(page.getByRole("link", { name: /^Harvest tour/u })).toHaveText([
    "Harvest tour of a new family",
  ]);

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(messagesOn(page).getByText("52 are back.")).toBeVisible();
});

it("empties a field in many only when somebody says so and agrees", async () => {
  const note = "They come by bus";
  const [first = "", second = "", weekend = ""] = await addVisits(
    ["Mill tour 1", "Mill tour 2", "Weekend tour"],
    { note },
  );
  const noteOf = async (id: string) =>
    (await staff.call("records.open", { collection: "visits", id })).record.values["note"];
  const page = await openStudio();
  await openPage(page, "School visits");
  await page.getByRole("searchbox", { name: /^Search/u }).fill("Mill");
  await expect(page.getByText("2", { exact: true })).toBeVisible();
  await page.getByRole("checkbox", { name: "Select all on this page" }).click();
  await page.getByRole("button", { name: "Change…" }).click();
  const form = page.getByRole("dialog");
  await form.getByRole("combobox", { name: "What do you want to change?" }).click();
  await page.getByRole("option", { name: "Note" }).click();
  await form.getByRole("button", { name: "Change 2" }).click();
  await expect(form.getByRole("textbox", { name: "Note" })).toHaveAttribute("aria-invalid", "true");
  expect(await noteOf(first)).toBe(note);

  await form.getByRole("checkbox", { name: "Empty Note" }).click();
  await form.getByRole("button", { name: "Change 2" }).click();
  const question = page.getByRole("alertdialog", { name: "Empty Note in 2?" });
  await question.getByRole("button", { name: "Empty it in 2" }).click();
  await expect(messagesOn(page).getByText("2 are changed.")).toBeVisible();
  expect([await noteOf(first), await noteOf(second)]).toEqual([null, null]);
  expect(await noteOf(weekend)).toBe(note);
});

it("shows nothing in a saved list that lost a part of its question", async () => {
  await addVisits(["Lantern tour"]);
  const list = { operation: "records.list", collection: "visits" } as const;
  const id = crypto.randomUUID();
  await staff.call("staff.save_view", {
    id,
    name: "Autumn fair",
    isCounted: false,
    list,
    asked: { collection: "visits", show: "all", search: null, where: {}, orderBy: [] },
    view: { list: "a list of the page that is gone" },
  });
  const page = await openStudio();
  await openPage(page, "School visits");
  await expect(page.getByRole("link", { name: "Lantern tour" })).toBeVisible();
  const address = new URL(page.url());
  address.search = `?list=${id}&q=Lantern`;
  await page.goto(address.href);
  await expect(page.getByText("This list doesn't work any more")).toBeVisible();
  await expect(page.getByRole("link", { name: "Lantern tour" })).toHaveCount(0);
});

it("finds out who changed a record, and what stood there before", async () => {
  const [id = ""] = await addVisits(["Orchard tour"], { note: "They come by bus" });
  const { record } = await staff.call("records.open", { collection: "visits", id });
  const { version } = record;
  const values = { note: "They come on foot" };
  await staff.call("records.change", { collection: "visits", id, version, values });
  const page = await openStudio();
  await openPage(page, "School visits");
  await page.getByRole("link", { name: "Orchard tour" }).click();
  // The list has a button with this name too, and stays until the record is there.
  await expect(page.getByRole("heading", { name: "Orchard tour" })).toBeVisible();
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Who did what with it" }).click();
  await page.getByRole("link", { name: "Changed Orchard tour" }).click();
  const line = page.getByRole("dialog", { name: "Changed Orchard tour" });
  await expect(line).toContainText("Developer");
  await expect(line).toContainText(/Before\s*They come by bus\s*After\s*They come on foot/u);
});

it("keeps a list with its number for the whole team", async () => {
  await addVisits(["Harbour school A", "Harbour school B", "Weekend tour"]);
  const page = await openStudio();
  await openPage(page, "School visits");
  await page.getByRole("searchbox", { name: /^Search/u }).fill("Harbour");
  await expect(page.getByText("2", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Save this list" }).click();
  await page.getByRole("dialog").getByRole("textbox", { name: "Name" }).fill("From the harbour");
  await page.getByRole("checkbox", { name: /how many there are$/u }).click();
  await page.getByRole("button", { name: "Save list" }).click();
  await expect(messagesOn(page).getByText("List saved")).toBeVisible();

  const { url } = await staff.call("staff.invite", {
    email: "sam@millstreet.example",
    role: "helper",
  });
  const colleague = await openBrowser();
  await colleague.goto(url);
  await colleague.getByLabel("Your name").fill("Sam Brennan");
  await colleague.getByLabel("Choose a password").fill("frogs in the pond");
  await colleague.getByRole("button", { name: "Get started" }).click();
  await openPage(colleague, "School visits");
  const list = colleague.getByRole("radio", { name: "From the harbour" });
  await expect(list).toHaveAccessibleName(/^From the harbour\s*2$/u);
  const weekend = colleague.getByRole("link", { name: "Weekend tour" });
  await expect(weekend).toBeVisible();
  await list.click();
  await expect(weekend).toHaveCount(0);
  await expect(colleague.getByRole("link", { name: /^Harbour school/u })).toHaveCount(2);
});

it("leads an address of the old website to the page that is there now", async () => {
  await addFair();
  const page = await openStudio();
  await openPage(page, "Website", "Old addresses");
  await page.getByRole("button", { name: "Add an address" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Old address").fill("https://old-school.example/fairs/2027.html");
  await dialog.getByRole("combobox", { name: "Page" }).fill("fair");
  await page
    .getByRole("option", { name: /Spring fair/u })
    .first()
    .click();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("/fairs/2027.html")).toBeVisible();
  const redirect = await fetch(siteUrl("/fairs/2027.html"), { redirect: "manual" });
  expect(redirect.status).toBe(301);
  expect(redirect.headers.get("location")).toBe(new URL("/news/spring-fair", redirect.url).href);
  expect(await visit("/news/spring-fair")).toContain("Come and see us.");
});

const addVisit = (id: string, family: string) =>
  staff.call("records.create", {
    collection: "visits",
    id,
    values: {
      family,
      email: "family@example.com",
      children: 1,
      days: [{ id: "a", day: "2027-03-01" }],
    },
  });

it("does the same when a card moves as when somebody edits the field", async () => {
  await addVisit("lindqvist", "The Lindqvists");
  await addVisit("haddad", "The Haddads");
  const page = await openStudio();

  // A colleague writes it meanwhile, and it stays.
  const noteAbout = async (id: string) => {
    const visit = { collection: "visits", id };
    const { version } = (await staff.call("records.open", visit)).record;
    await staff.call("records.change", { ...visit, version, values: { note: "By bus" } });
  };
  await openPage(page, "School visits");
  await page.getByRole("searchbox", { name: /^Search/u }).fill("Lindqvist");
  await expect(page).toHaveURL(/q=Lindqvist/u);
  await page.getByRole("combobox", { name: "Show as" }).click();
  await page.getByRole("option", { name: "Board" }).click();
  const confirmed = page.getByRole("list", { name: "Confirmed" });
  const card = page.getByRole("listitem").filter({ hasText: "The Lindqvists" }).last();
  await expect(card).toBeVisible();
  await noteAbout("lindqvist");
  await card.dragTo(confirmed);
  await expect(page.getByText("The Lindqvists: Confirmed")).toBeVisible();

  await page.goto(new URL("/studio/records/visits/haddad", page.url()).href);
  await page.getByRole("combobox", { name: "Status" }).click();
  await page.getByRole("option", { name: "Confirmed" }).click();
  await noteAbout("haddad");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(messagesOn(page).getByText("Saved")).toBeVisible();

  const doneTo = async (id: string) => {
    const { record } = await staff.call("records.open", { collection: "visits", id });
    const { items } = await staff.call("activity.list", { search: null, cursor: null });
    const [last] = items.filter(({ thing }) => thing?.id === id);
    const { status, note } = record.values;
    return { status, note, changes: last?.changes };
  };
  const confirmedVisit = {
    status: "Confirmed",
    note: "By bus",
    changes: [{ label: "Status" }],
  };
  expect(await doneTo("haddad")).toMatchObject(confirmedVisit);
  expect(await doneTo("lindqvist")).toMatchObject(confirmedVisit);
  await settle();
  expect(await emails()).toEqual([]);
});

const addLesson = (id: string, child: string, day: string) =>
  staff.call("records.create", {
    collection: "lessons",
    id,
    values: {
      child,
      teacher: "Mira",
      startsAt: { $date: `${day}T10:05:00.000Z` },
      endsAt: { $date: `${day}T10:50:00.000Z` },
    },
  });

it("moves a lesson once it is put down, and back where its teacher has no time", async () => {
  await addLesson("drums", "Tomi", "2021-03-02");
  await addLesson("flute", "Noor", "2021-03-03");
  const page = await openStudio();
  // The site has a calendar for these, so the list opens as one.
  await page.goto(new URL("/studio/records/lessons?day=2021-03-03", page.url()).href);
  await page.getByLabel(/^Tomi, .*2 Mar 2021, 10:05 to 10:50, Mira$/u).focus();
  const press = async (...keys: readonly string[]) => {
    for (const key of keys) await page.keyboard.press(key);
  };
  await press("ArrowDown", "Space", "ArrowRight", "Escape");
  const refresh = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await page.route("**/staff/call", async (route) => {
    if (route.request().postData()?.includes("records.list")) {
      refresh.resolve();
      await release.promise;
    }
    await route.continue();
  });
  const moved = page.getByLabel(/^Tomi, .*2 Mar 2021, 10:35 to 11:20, Mira$/u);
  try {
    await press("Space", "ArrowDown", "ArrowDown", "Space");
    await refresh.promise;
    await expect(messagesOn(page).getByText("Tomi is moved")).toBeHidden();
  } finally {
    release.resolve();
  }
  await expect(messagesOn(page).getByText("Tomi is moved")).toBeVisible();
  await expect(moved).toBeFocused();
  await press("Space", "ArrowRight", "Space");
  await expect(messagesOn(page).getByText("Mira already has something then.")).toBeVisible();
  await expect(moved).toBeFocused();
  const { record } = await staff.call("records.open", { collection: "lessons", id: "drums" });
  expect(record.values["startsAt"]).toEqual({ $date: "2021-03-02T10:35:00.000Z" });
});

it("shows no free days of a week until both of its questions are answered", async () => {
  await addLesson("cello", "Priya", "2021-05-12");
  const page = await openStudio();
  const main = page.getByRole("main");
  const week = main.getByRole("region", { name: "Lessons" });
  const waits = week.getByRole("status", { name: "Loading" });
  const day = week.getByRole("list").first();
  await page.goto(new URL("/studio/records/lessons?day=2021-05-05", page.url()).href);
  await expect(day).toBeVisible();

  const held: Route[] = [];
  await page.route("**/staff/call", async (route) => {
    if (route.request().postData()?.includes('"records.list"')) held.push(route);
    else await route.continue();
  });
  await week.getByRole("button", { name: "Next week" }).click();
  await expect(waits).toBeAttached();
  await expect(day).toHaveCount(0);
  await expect.poll(() => held.length).toBe(2);
  await held[0]?.continue();
  await expect(waits).toBeAttached();
  await held[1]?.continue();
  await expect(week.getByLabel(/^Priya, /u)).toBeVisible();
  await expect(waits).toHaveCount(0);
});

it("says when the lesson calendar may lack bookings, and shows them on retry", async () => {
  const page = await openStudio();
  await page.clock.install();
  await page.goto(new URL("/studio/records/lessons?day=2021-04-07", page.url()).href);
  const main = page.getByRole("main");
  const week = main.getByRole("region", { name: "Lessons" });
  const alert = main.getByRole("alert");
  const retry = main.getByRole("button", { name: "Try again" });
  await expect(week).toBeVisible();

  /** The connection drops, and staff come back to the tab. */
  const refreshOffline = async () => {
    await page.route("**/staff/call", (route) =>
      route.request().postData()?.includes('"records.list"') ? route.abort() : route.continue(),
    );
    await page.clock.fastForward(15_000);
    await page.evaluate(() =>
      document.dispatchEvent(new Event("visibilitychange", { bubbles: true })),
    );
    await expect(alert).toContainText("Check your connection", { timeout: 10_000 });
    await page.unroute("**/staff/call");
  };
  await addLesson("harp", "Ines", "2021-04-07");
  await refreshOffline();
  await expect(week).toHaveCount(0);
  await retry.click();
  await expect(week.getByLabel(/^Ines, /u)).toBeVisible();
  await expect(alert).toHaveCount(0);

  await addLesson("viola", "Omar", "2021-04-08");
  await refreshOffline();
  await expect(week.getByLabel(/^Ines, /u)).toBeVisible();
  await retry.click();
  await expect(week.getByLabel(/^Omar, /u)).toBeVisible();
  await expect(alert).toHaveCount(0);
});
