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
  const { items } = await staff.call("shop.orders", {
    status: "paid",
    search: "",
    cursor: null,
  });
  await staff.call("shop.mark_sent", { id: items[0]?.id ?? "", trackingUrl: null });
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
