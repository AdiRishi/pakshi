import { expect, type Page } from "@playwright/test";
import { it } from "vitest";

import { addJumper, millStreet, openCheckout, settle, staff } from "./studio/school";

async function checkout(hasScripts = true) {
  const { small } = await addJumper("Checkout jumper", 20);
  const save = (id: string, name: string, goesTo: string[], price: number) =>
    staff.call("shop.save_delivery", {
      id,
      revision: 0,
      name: { "en-GB": name },
      help: {},
      goesTo,
      notTo: [],
      collects: false,
      price: { by: "order", price: { $money: [price, "GBP"] } },
      freeFrom: null,
      notFor: [],
    });
  await save("abroad", "By air", ["US", "IN", "AE"], 900);
  await save("tomorrow", "By tomorrow", ["GB"], 1200);
  return openCheckout([small], { hasScripts });
}

const country = (page: Page) => page.getByLabel("Country");
const pay = (page: Page) => page.getByRole("button", { name: /^Pay £/u });

async function fill(page: Page, values: Readonly<Record<string, string>>) {
  for (const [label, value] of Object.entries(values))
    await page.getByLabel(label, { exact: true }).fill(value);
}

it("never takes the state of one country for another, and keeps what else somebody typed", async () => {
  const page = await checkout();
  await fill(page, { "Email address": "emily@home.example", Name: "Emily Carter" });
  await country(page).selectOption({ label: "United States" });
  await page.getByLabel("State").selectOption({ label: "Georgia" });
  await fill(page, { "Street and number": "14 Hill Road", City: "Mumbai", "ZIP code": "30301" });

  await country(page).selectOption({ label: "India" });
  await expect(page.getByLabel("PIN code")).toHaveValue("");
  // "GA" is Goa there.
  await expect(page.getByLabel("State")).toHaveValue("");
  await expect(page.getByLabel("Street and number")).toHaveValue("14 Hill Road");
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Emily Carter");

  await fill(page, { "PIN code": "400050" });
  await pay(page).click();
  await page.getByRole("button", { name: "Pay", exact: true }).click();
  await expect
    .poll(async () => {
      const [order] = (
        await staff.call("orders.list", { show: "all", search: "Emily", cursor: null })
      ).items;
      return order && (await staff.call("orders.get", { order: order.id })).address?.lines;
    })
    .toEqual(["Emily Carter", "14 Hill Road", "Mumbai 400050", "Maharashtra", "India"]);
});

it("keeps keyboard focus on the country when the address fields change", async () => {
  const page = await checkout();
  const address = page.url();
  await fill(page, { "Email address": "emily@home.example" });
  await country(page).press("i");
  await expect(page.getByLabel("PIN code")).toBeVisible();
  await expect(country(page)).toBeFocused();
  await expect(page.getByLabel("Email address")).toHaveValue("emily@home.example");
  expect(page.url()).toBe(address);
});

it("keeps the address a browser fills while the new country's fields load", async () => {
  const page = await checkout();
  const address = page.url();
  // What a browser does with a saved address: each field in the order of the page, at once.
  await page.evaluate(() => {
    const values = {
      country: "US",
      line1: "350 Fifth Avenue",
      city: "New York",
      postcode: "10118",
    };
    for (const [name, value] of Object.entries(values)) {
      const field = document.querySelector(`[name="${name}"]`);
      if (!(field instanceof HTMLInputElement || field instanceof HTMLSelectElement)) continue;
      field.value = value;
      field.dispatchEvent(new Event("input", { bubbles: true }));
      field.dispatchEvent(new Event("change", { bubbles: true }));
    }
  });
  await expect(page.getByLabel("ZIP code")).toHaveValue("10118");
  await expect(page.getByLabel("Street and number")).toHaveValue("350 Fifth Avenue");
  await expect(page.getByLabel("City")).toHaveValue("New York");
  expect(page.url()).toBe(address);
});

it("updates the order total and pay button when the buyer changes delivery", async () => {
  const page = await checkout();
  const total = page.getByRole("definition").last();
  await expect(page.getByRole("radio")).toHaveCount(2);
  await page.getByRole("radio", { name: /Royal Mail/u }).check();
  await expect(total).toHaveText("£21.95");
  await expect(pay(page)).toHaveText("Pay £21.95");
  await page.getByRole("radio", { name: /By tomorrow/u }).check();
  await expect(total).toHaveText("£30.00");
  await expect(pay(page)).toHaveText("Pay £30.00");
});

it("focuses the error summary and links to missing fields without JavaScript", async () => {
  const page = await checkout(false);
  await expect(page.getByRole("button")).toHaveText([
    "Show the fields for this country",
    /^Pay £/u,
  ]);
  await fill(page, { "Email address": "emily@home.example" });
  await country(page).selectOption({ label: "United Arab Emirates" });
  await page.getByRole("button", { name: "Show the fields for this country" }).click();
  await expect(page.getByLabel("Email address")).toHaveValue("emily@home.example");
  await fill(page, { Name: "Fatima Al Mansoori", "Street and number": "Villa 12, Street 4" });
  await pay(page).click();

  const wrong = page.getByRole("alert");
  await expect(wrong).toBeFocused();
  await expect(wrong.getByRole("link")).toHaveText(["Phone number", "Emirate"]);
  await wrong.getByRole("link", { name: "Emirate" }).click();
  await expect(page.getByLabel("Emirate")).toBeFocused();
});

it("clears the US state and asks for an Indian PIN code without JavaScript", async () => {
  const page = await checkout(false);
  await country(page).selectOption({ label: "United States" });
  await page.getByRole("button", { name: "Show the fields for this country" }).click();
  await page.getByLabel("State").selectOption({ label: "Georgia" });
  await fill(page, { "Email address": "emily@home.example", Name: "Emily Carter" });
  await fill(page, { "Street and number": "14 Hill Road", City: "Mumbai", "ZIP code": "30301" });
  await country(page).selectOption({ label: "India" });
  await pay(page).click();
  await expect(page.getByRole("alert").getByRole("link")).toHaveText(["PIN code"]);
  await expect(page.getByLabel("State")).toHaveValue("");
});

it("bills a company in another country without touching the delivery address", async () => {
  await staff.call("invoices.save_issuer", {
    id: null,
    issuer: millStreet,
    next: { invoice: null, credit_note: null },
  });
  const page = await checkout();
  const company = page.getByRole("group", { name: "Company details" });
  await fill(page, { "Email address": "emily@home.example", Name: "Emily Carter" });
  await fill(page, { "Street and number": "14 Hill Road", "Town or city": "Leeds" });
  await fill(page, { Postcode: "LS1 1AA" });
  await page.getByLabel(/Recipient's name/u).fill("Sam Green");

  const forCompany = page.getByRole("checkbox", { name: "I'm buying for a company" });
  await forCompany.check();
  await company.getByLabel("Legal name").fill("Lagoon Textiles Ltd");
  await company.getByLabel("Street and number").fill("8 Royal Road");
  await company.getByLabel("VAT").fill("GB123456789");
  await company.getByLabel("Country").selectOption({ label: "Mauritius" });
  await company.getByLabel("BRN").fill("C07012345");
  await expect(company.getByLabel("VAT")).toHaveValue("");
  await expect(company.getByLabel("Street and number")).toHaveValue("8 Royal Road");
  await company.getByLabel("Town or city").fill("Port Louis");
  await expect(country(page).first()).toHaveValue("GB");

  await forCompany.uncheck();
  await expect(company).toBeHidden();
  await forCompany.check();
  await expect(company.getByLabel("BRN")).toHaveValue("C07012345");
  await pay(page).click();
  await page.getByRole("button", { name: "Pay", exact: true }).click();
  await expect
    .poll(async () => {
      const [order] = (
        await staff.call("orders.list", { show: "all", search: "Emily", cursor: null })
      ).items;
      if (!order) return null;
      // A job writes the invoice.
      await settle();
      const about = { source: "shop", sourceId: order.id };
      const [invoice] = await staff.call("invoices.about", about);
      const { address } = await staff.call("orders.get", { order: order.id });
      return (
        invoice && {
          lines: address?.lines,
          buyer: (await staff.call("invoices.get", { id: invoice.id })).document.buyer,
        }
      );
    })
    .toEqual({
      lines: ["Sam Green", "14 Hill Road", "Leeds", "LS1 1AA", "United Kingdom"],
      buyer: {
        kind: "business",
        name: "Lagoon Textiles Ltd",
        place: {
          line1: "8 Royal Road",
          line2: "",
          city: "Port Louis",
          region: "",
          postcode: "",
          country: "MU",
        },
        taxNumber: null,
        otherNumbers: [{ name: "BRN", number: "C07012345" }],
      },
    });
});
