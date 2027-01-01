import { expect, type Page } from "@playwright/test";
import { it } from "vitest";

import { emails, messagesOn, openPage, openStudio, sendEnquiry, settle, staff } from "./school";

const desk = { width: 1440, height: 900 };

/** Puts a value into a field at the cursor, as somebody does with the menu beside its label. */
async function insert(page: Page, field: string, value: string) {
  await page.getByRole("button", { name: `Insert into ${field}` }).click();
  await page.getByRole("menuitem", { name: value }).click();
}

async function publish(page: Page) {
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(messagesOn(page).getByText("Email published")).toBeVisible();
}

it("leads from a form to its reply, tests it unpublished, publishes it and shows what became of it", async () => {
  const page = await openStudio(desk);
  const main = page.getByRole("main");
  await page.goto(new URL("/studio/records/enquiries/settings", page.url()).href);
  await main.getByRole("link", { name: "Open in Emails" }).click();
  await expect(main.getByText(/doesn't exist in French.*get it in English/u)).toBeVisible();

  await main.getByRole("textbox", { name: "Subject" }).fill("Thanks, ");
  await insert(page, "Subject", "Your name");
  await expect(main.getByText("Thanks, Jo")).toBeVisible();
  await main.getByRole("button", { name: "Send a test" }).click();
  await expect(messagesOn(page).getByText(/test inbox/u)).toBeVisible();
  await sendEnquiry({ name: "Dawn", email: "dawn@home.example", message: "Is it open?" });
  await settle();
  const subjectFor = async (reader: string) =>
    (await emails()).findLast(({ to }) => to === reader)?.subject;
  expect((await emails()).map(({ subject }) => subject)).toContain("Thanks, Jo");
  expect(await subjectFor("dawn@home.example")).toBe("We have your message");

  await publish(page);
  await sendEnquiry({ name: "Ezra", email: "ezra@home.example", message: "Is it open?" });
  await settle();
  expect(await subjectFor("ezra@home.example")).toBe("Thanks, Ezra");

  await main.getByRole("link", { name: "Delivery history" }).click();
  const rows = main.getByRole("row", { name: /Enquiry received/u });
  await expect(rows).toHaveCount(3);
  await main.getByRole("radio", { name: "Tests" }).click();
  await expect(rows).toHaveCount(1);
  await rows.getByRole("link").click();
  await expect(page.getByRole("dialog").getByText(/stayed in the test inbox/u)).toBeVisible();
});

it("explains failed delivery history refreshes in French and lets staff retry", async () => {
  await sendEnquiry({ name: "Dawn", email: "dawn@home.example", message: "Is it open?" });
  await settle();
  const page = await openStudio(desk);
  await page.evaluate(() => localStorage.setItem("pakshi.studio.language", "fr"));
  await page.goto(new URL("/studio/emails/history?list=look", page.url()).href);
  const main = page.getByRole("main");
  const clear = main.getByText("Aucun problème d'envoi à vérifier");
  const alert = main.getByRole("alert");
  const retry = main.getByRole("button", { name: "Réessayer" });
  await expect(clear).toBeVisible();

  const refresh = () =>
    page.evaluate(() => document.dispatchEvent(new Event("visibilitychange", { bubbles: true })));
  await page.route("**/staff/call", (route) =>
    route.request().postData()?.includes('"email.history"') ? route.abort() : route.continue(),
  );
  await refresh();
  await expect(alert).toContainText("Vérifiez votre connexion", { timeout: 10_000 });
  await expect(clear).toHaveCount(0);
  await page.unroute("**/staff/call");
  await retry.click();
  await expect(clear).toBeVisible();
  await expect(alert).toHaveCount(0);

  await main.getByRole("radio", { name: "Tous" }).click();
  const delivery = main.getByRole("row", { name: /Dans la boîte de test/u });
  const link = delivery.getByRole("link");
  await link.focus();
  await page.route("**/staff/call", (route) =>
    route.request().postData()?.includes('"email.history"')
      ? route.fulfill({ status: 500, json: { failed: "Server error", request: "REQ-42" } })
      : route.continue(),
  );
  await refresh();
  await expect(alert).toContainText(/donnez ce numéro.*REQ-42/u, { timeout: 10_000 });
  await expect(link).toBeFocused();
  await page.unroute("**/staff/call");
  await retry.click();
  await expect(alert).toHaveCount(0);
  await expect(delivery).toBeVisible();
});

it("lets staff change only the greeting of a visit confirmation, in French on a phone", async () => {
  const page = await openStudio({ width: 390, height: 844 });
  const main = page.getByRole("main");
  await openPage(page, "Emails");
  await main.getByRole("link", { name: "Visit confirmation" }).click();
  await main.getByRole("link", { name: "French" }).click();

  const greeting = main.getByRole("textbox", { name: "First sentences" });
  await expect(greeting).toHaveValue("Bonjour {parent} et {child}");
  await expect(main.getByRole("textbox")).toHaveCount(1);
  await greeting.fill("Bienvenue ");
  await page.getByRole("button", { name: "Insert into First sentences" }).press("Enter");
  const child = page.getByRole("menuitem", { name: "child" });
  await expect(child).toBeVisible();
  await expect(page.getByRole("menuitem", { name: /room|salle/iu })).toHaveCount(0);
  await child.press("Enter");
  await page.keyboard.type(" et ");
  await insert(page, "First sentences", "parent");
  await page.keyboard.type(" !");

  await main.getByRole("radio", { name: "Preview" }).click();
  const preview = main.frameLocator("iframe");
  await expect(
    preview.getByRole("paragraph").filter({ hasText: "Bienvenue Lou et Jo !" }),
  ).toBeVisible();
  await expect(preview.getByText("Oak")).toBeVisible();
  await expect(preview.getByText("20 GBP")).toBeVisible();
  await expect(preview.getByRole("link", { name: "Voir la visite" })).toHaveAttribute(
    "href",
    "https://millstreet.example/visits/sample",
  );
  await expect(preview.getByRole("paragraph").filter({ hasText: /Places\s*2/u })).toBeVisible();
  await publish(page);
  const { languages } = await staff.call("email.open", { id: "site.visit.confirmed@3" });
  expect(languages.map(({ language, texts }) => [language, texts])).toEqual([
    ["en-GB", {}],
    ["fr", { opening: "Bienvenue {child} et {parent} !" }],
  ]);
});

it("asks whose words stay when two people change the same place, and keeps both elsewhere", async () => {
  const id = "accounts.invited";
  const colleague = (subject: { from: string | null; to: string }) =>
    staff.call("email.change", { id, texts: { fr: { subject } } });
  const page = await openStudio(desk);
  const main = page.getByRole("main");
  await openPage(page, "Emails");
  await main.getByRole("link", { name: "Invitation to the website" }).click();
  await main.getByRole("link", { name: "French" }).click();
  const subject = main.getByRole("textbox", { name: "Subject" });
  const note = main.getByRole("textbox", { name: "Your own note" });
  await note.fill("Sonnez à la porte bleue.");
  await colleague({ from: null, to: "Entrez" });
  const button = page.getByRole("button", { name: "Publish", exact: true });
  await button.click();
  await expect(subject).toHaveValue("Entrez");

  await subject.fill("Bienvenue");
  await colleague({ from: "Entrez", to: "Venez" });
  await button.click();
  await expect(page.getByText("Choose the wording to keep")).toBeVisible();
  await expect(subject).toHaveValue("Bienvenue");
  await main.getByRole("button", { name: "Use saved value" }).click();
  await expect(subject).toHaveValue("Venez");
  await expect(button).toHaveCount(0);
  const { languages } = await staff.call("email.open", { id });
  expect(languages.find(({ language }) => language === "fr")?.texts).toEqual({
    subject: "Venez",
    note: "Sonnez à la porte bleue.",
  });
});

it("leaves the French email untested after a test of the English one", async () => {
  const page = await openStudio(desk);
  const main = page.getByRole("main");
  await openPage(page, "Emails");
  await main.getByRole("link", { name: "Invitation to the website" }).click();
  const outcome = main.getByText("In the test inbox", { exact: true });
  await main.getByRole("button", { name: "Send a test" }).click();
  await settle();
  await expect(outcome).toBeVisible();

  await main.getByRole("link", { name: "French" }).click();
  await expect(main.getByRole("textbox", { name: "Subject" })).toHaveAttribute("lang", "fr");
  await expect(outcome).toHaveCount(0);
  await main.getByRole("button", { name: "Send a test" }).click();
  await settle();
  await expect(outcome).toBeVisible();
});
