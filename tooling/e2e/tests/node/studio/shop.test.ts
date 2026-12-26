import { expect, type Page } from "@playwright/test";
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

const phone = { width: 390, height: 844 };
const numberOf = async (page: Page) =>
  (await page.getByRole("heading", { level: 1, name: /^Order \d/u }).textContent()) ?? "";
const stockOf = async (product: string) =>
  Object.fromEntries(
    (await staff.call("shop.stock", { products: [product] })).map(({ options, stock }) => [
      options["Size"],
      stock,
    ]),
  );

it("says what is left until the shop can sell, and sets a price for the delivery", async () => {
  const page = await openStudio();
  await page.getByRole("link", { name: "Say how orders reach your buyers" }).click();
  await page.getByRole("link", { name: "New way of delivery" }).click();
  await page.getByLabel("Name (English)").fill("Tracked 48");
  await page.getByLabel("Price").fill("4.50");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "Tracked 48" })).toContainText("£4.50");
  await openPage(page, "Home");
  const step = page.getByRole("listitem").filter({ hasText: "Say how orders reach your buyers" });
  await expect(step).toContainText("Done");
});

it("packs and sends two orders in a row, the oldest first, on a phone", async () => {
  const { small, medium } = await addJumper("Winter jumper", 5);
  await order([small, medium]);
  await order([medium]);
  const page = await openStudio(phone);
  await page
    .getByRole("main")
    .getByRole("link", { name: /Orders to pack/u })
    .click();
  await page
    .getByRole("main")
    .getByRole("link", { name: /Winter jumper, S and Winter jumper, M/u })
    .click();
  const first = await numberOf(page);
  await page.getByRole("checkbox", { name: "Winter jumper, S" }).click();
  await page.getByRole("checkbox", { name: "Winter jumper, M" }).click();
  await page.getByLabel("Tracking link").fill("https://post.example/AB1");
  await page.getByRole("button", { name: "Mark as sent" }).click();

  // The next one opens by itself, and it was paid later.
  await expect(
    messagesOn(page).getByText(`${first} is marked as sent. Asha Verma gets an email.`),
  ).toBeVisible();
  await expect(page.getByRole("checkbox")).toHaveCount(1);
  expect(await numberOf(page)).not.toBe(first);
  await page.getByRole("button", { name: "Mark as sent" }).click();
  await expect(page.getByText("Nothing to pack")).toBeVisible();
  await settle();
  const sent = (await emails()).filter(({ subject }) => subject.endsWith("is on its way"));
  expect(sent.map(({ text }) => text.includes("https://post.example/AB1"))).toEqual([true, false]);
});

it("counts the stock with the keyboard while somebody buys", async () => {
  const { product, small } = await addJumper("Summer shirt", 2);
  const page = await openStudio();
  await page.clock.install();
  await page.reload();
  await openPage(page, "Products", "Stock");
  await page.getByRole("textbox", { name: "Search Stock" }).fill("summer");
  const input = (size: string) => page.getByRole("textbox", { name: size, exact: true });
  await input("S").fill("10");
  await input("S").press("Enter");
  await page.keyboard.type("7");
  // Somebody counted 10 of what were 2. One of the 10 is sold before they save.
  await order([small]);
  await page.getByRole("button", { name: "Save 2 numbers" }).click();
  await expect(messagesOn(page).getByText("2 numbers are saved")).toBeVisible();
  expect(await stockOf(product)).toEqual({ S: 9, M: 7 });

  // The page stays open, and whoever counts next starts from what is there then.
  await order([small]);
  await page.clock.fastForward(30_000);
  await expect(input("S")).toHaveValue("8");
});

it("takes one of two things back with its money, and cancels the rest", async () => {
  const { product, small, medium } = await addJumper("Rain coat", 3);
  await order([small, medium]);
  const page = await openStudio();
  await openPage(page, "Orders");
  await page
    .getByRole("link", { name: /Asha Verma/u })
    .last()
    .click();
  await page.getByRole("button", { name: "Take things back" }).click();
  const dialog = page.getByRole("dialog", { name: "Take things back" });
  await dialog.getByRole("button", { name: "One more: Rain coat, S" }).click();
  await expect(dialog).toContainText(
    "Back into the stock: Rain coat, S. £18.00 goes back to Asha Verma, and £21.95 stays with you.",
  );
  // Until the price of another choice is there, nobody can give back the one before.
  const { promise: answered, resolve: answer } = Promise.withResolvers<void>();
  await page.route("**/staff/call", async (route) => {
    if (route.request().postData()?.includes("shop.price_things")) await answered;
    await route.continue();
  });
  await dialog.getByRole("button", { name: "One more: Rain coat, M" }).click();
  await expect(dialog.getByRole("button", { name: /^Take back/u })).toBeDisabled();
  answer();
  await expect(dialog.getByRole("button", { name: /give back £36.00/u })).toBeEnabled();
  await dialog.getByRole("button", { name: "One less: Rain coat, M" }).click();
  await dialog.getByRole("button", { name: "Take back and give back £18.00" }).click();
  await expect(
    page.getByText("took this back and asked for £18.00 to go back: Rain coat, S."),
  ).toBeVisible();
  expect(await stockOf(product)).toEqual({ S: 3, M: 2 });

  await page.getByRole("button", { name: "Cancel the order" }).click();
  const question = page.getByRole("alertdialog");
  await expect(question).toContainText("£21.95 goes back to Asha Verma.");
  await expect(question).toContainText("Back into the stock: Rain coat, M.");
  await question.getByRole("button", { name: "Cancel the order" }).click();
  await expect(page.getByText("Cancelled", { exact: true })).toBeVisible();
  expect(await stockOf(product)).toEqual({ S: 3, M: 3 });
});

it("sells a new product in two sizes and two colours", async () => {
  const page = await openStudio();
  await openPage(page, "Products");
  await page.getByRole("link", { name: "New entry" }).first().click();
  await page.getByLabel("Name", { exact: true }).fill("Scarf");
  const add = async (choice: string, values: readonly string[]) => {
    await page.getByRole("button", { name: "Add sizes or colours" }).click();
    await page.getByRole("menuitem", { name: choice }).click();
    for (const value of values) {
      await page.keyboard.type(value);
      await page.keyboard.press("Enter");
    }
  };
  await add("Size", ["Short", "Long"]);
  await add("Colour", ["Moss", "Rust"]);
  await page.getByLabel("All, Price").fill("30");
  await page.getByLabel("Long, Rust, Price").fill("35");
  await page.getByLabel("Short, Moss", { exact: true }).fill("4");
  await page.getByRole("button", { name: "Save one number" }).click();
  await expect(messagesOn(page).getByText("One number is saved")).toBeVisible();
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await page
    .getByRole("dialog", { name: /^Publish/u })
    .getByRole("button", { name: "Publish" })
    .click();
  await expect(messagesOn(page).getByText("It's online")).toBeVisible();

  const id = page.url().split("/").at(-1) ?? "";
  const { languages } = await staff.call("content.open", { collection: "shop/products", id });
  expect(languages[0]?.values).toMatchObject({
    variants: [
      { options: [{ value: "Short" }, { value: "Moss" }], price: { $money: [3000, "GBP"] } },
      { options: [{ value: "Short" }, { value: "Rust" }], price: { $money: [3000, "GBP"] } },
      { options: [{ value: "Long" }, { value: "Moss" }], price: { $money: [3000, "GBP"] } },
      { options: [{ value: "Long" }, { value: "Rust" }], price: { $money: [3500, "GBP"] } },
    ],
  });
  expect(await staff.call("shop.stock", { products: [id] })).toMatchObject([
    { options: { Size: "Short", Colour: "Moss" }, stock: 4, isCounted: true },
    { isCounted: false },
    { isCounted: false },
    { isCounted: false },
  ]);
});
