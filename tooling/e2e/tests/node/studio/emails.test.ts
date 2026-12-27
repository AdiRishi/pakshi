import { expect } from "@playwright/test";
import { it } from "vitest";

import {
  addJumper,
  emails,
  messagesOn,
  openPage,
  openStudio,
  order,
  settle,
  staff,
} from "./school";

it("lets staff edit only the greeting of a visit confirmation and test it in French", async () => {
  const page = await openStudio({ width: 1440, height: 900 });
  await openPage(page, "Settings");
  const main = page.getByRole("main");
  await main.getByRole("link", { name: "Emails" }).click();
  await main.getByRole("link", { name: "Visit confirmation" }).click();
  await main.getByRole("link", { name: "French" }).click();

  const greeting = main.getByRole("textbox", { name: "First sentences" });
  await expect(greeting).toHaveValue("Bonjour {parent} et {child}");
  await expect(main.getByRole("textbox")).toHaveCount(1);
  await greeting.fill("Bienvenue ");
  await main.getByRole("button", { name: "child" }).click();
  await page.keyboard.type(" et ");
  await main.getByRole("button", { name: "parent" }).click();
  await page.keyboard.type(" !");
  const preview = main.frameLocator("iframe");
  await expect(
    preview.getByRole("paragraph").filter({ hasText: "Bienvenue Lou et Jo !" }),
  ).toBeVisible();
  await expect(preview.getByRole("paragraph").filter({ hasText: /Places\s*2/u })).toBeVisible();
  await page.getByRole("button", { name: "Send it to myself" }).click();
  await expect(messagesOn(page).getByText(/local inbox/u)).toBeVisible();
  await settle();
  const sent = (await emails()).find(({ subject }) => subject === "Votre visite");
  expect(sent?.text).toContain("Bienvenue Lou et Jo !");
  expect(sent?.text).toContain("Places\n2");

  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(messagesOn(page).getByText("Email saved")).toBeVisible();
  const { languages } = await staff.call("email.open", { id: "site.visit.confirmed@3" });
  expect(languages.map(({ language, texts }) => [language, texts])).toEqual([
    ["en-GB", {}],
    ["fr", { opening: "Bienvenue {child} et {parent} !" }],
  ]);
});

it("puts an email into the words of the staff, and buyers get those", async () => {
  const { small } = await addJumper("Autumn jumper", 5);
  const page = await openStudio({ width: 1440, height: 900 });
  await openPage(page, "Settings");
  const main = page.getByRole("main");
  await main.getByRole("link", { name: "Emails" }).click();
  await main.getByRole("link", { name: "The order is on its way" }).click();

  const subject = main.getByRole("textbox", { name: "Subject" });
  await subject.fill("We packed ");
  await main.getByRole("button", { name: "Number of the order" }).first().click();
  await page.keyboard.type(" for you");
  await expect(subject).toHaveValue("We packed {Number of the order} for you");
  await main.getByRole("textbox", { name: "Your own note" }).fill("Ring the bell <b>twice</b>.");
  const preview = main.frameLocator("iframe");
  await expect(preview.getByText("Ring the bell <b>twice</b>.")).toBeVisible();
  await expect(main.getByText(/We packed \d+ for you/u)).toBeVisible();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(messagesOn(page).getByText("Email saved")).toBeVisible();

  await order([small]);
  const { items } = await staff.call("orders.list", { show: "to_send", search: "", cursor: null });
  await staff.call("orders.send", { id: items[0]?.id ?? "", tracking: null });
  await settle();
  const sent = (await emails()).find((email) => email.subject.startsWith("We packed"));
  expect(sent?.subject).toMatch(/^We packed \d+ for you$/u);
  expect(sent?.text).toContain("Ring the bell <b>twice</b>.");
});

it("asks whose words stay when two people change the same place, and keeps both elsewhere", async () => {
  const id = "accounts.invited";
  const colleague = (subject: { from: string | null; to: string }) =>
    staff.call("email.change", { id, texts: { fr: { subject } } });
  const page = await openStudio({ width: 1440, height: 900 });
  await openPage(page, "Settings");
  const main = page.getByRole("main");
  await main.getByRole("link", { name: "Emails" }).click();
  await main.getByRole("link", { name: "Invitation to the website" }).click();
  await main.getByRole("link", { name: "French" }).click();
  const subject = main.getByRole("textbox", { name: "Subject" });
  const note = main.getByRole("textbox", { name: "Your own note" });
  await note.fill("Sonnez à la porte bleue.");
  await colleague({ from: null, to: "Entrez" });
  const save = page.getByRole("button", { name: "Save", exact: true });
  await save.click();
  await expect(subject).toHaveValue("Entrez");

  await subject.fill("Bienvenue");
  await colleague({ from: "Entrez", to: "Venez" });
  await save.click();
  await expect(page.getByText("Choose whose words stay")).toBeVisible();
  await expect(subject).toHaveValue("Bienvenue");
  await main.getByRole("button", { name: "Take theirs" }).click();
  await expect(subject).toHaveValue("Venez");
  await expect(save).toHaveCount(0);
  const { languages } = await staff.call("email.open", { id });
  expect(languages.find(({ language }) => language === "fr")?.texts).toEqual({
    subject: "Venez",
    note: "Sonnez à la porte bleue.",
  });
});
