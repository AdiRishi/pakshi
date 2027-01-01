import { expect, type Locator, type Page } from "@playwright/test";
import { it } from "vitest";

import { confirmHandover, numberOf, openOrder, openPacker } from "./packing";
import {
  addJumper,
  advanceTo,
  emails,
  messagesOn,
  openCheckout,
  openPage,
  openStudio,
  order,
  sendEnquiry,
  settle,
  staff,
} from "./school";

const phone = { width: 390, height: 844 };
/** What the clipboard has after somebody copied cells of a table. */
const paste = async (field: Locator, text: string) =>
  field.evaluate((input, copied) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", copied);
    input.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
    );
  }, text);
const chooseToSend = async (page: Page, name: RegExp, count: number) => {
  const boxes = page.getByRole("checkbox", { name });
  await expect(boxes).toHaveCount(count);
  for (const box of await boxes.all()) await box.click();
  await page.getByRole("button", { name: `Send ${count}` }).click();
};
const stockOf = async (product: string) =>
  Object.fromEntries(
    (await staff.call("stock.of", { products: [product] })).map(({ options, free }) => [
      options["Size"],
      free,
    ]),
  );

it("says what is left until the shop can sell, and sets a price for the delivery", async () => {
  const page = await openStudio();
  await page.getByRole("link", { name: "Say how orders reach your buyers" }).click();
  await page.getByRole("link", { name: "New way of delivery" }).click();
  await page.getByLabel("Name (English)").fill("Tracked 48");
  await page.getByRole("textbox", { name: "Price" }).fill("4.50");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "Tracked 48" })).toContainText("£4.50");
  await openPage(page, "Home");
  const step = page.getByRole("listitem").filter({ hasText: "Say how orders reach your buyers" });
  await expect(step).toContainText("Done");
});

it("opens the orders to send for a packer, and goes back to the one that they looked at", async () => {
  const { small } = await addJumper("Team hoodie", 2);
  await order([small]);
  const page = await openPacker("tom@millstreet.example");
  const row = page.getByRole("row").filter({ hasText: "Team hoodie" }).getByRole("link");
  await row.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: /^Order \d/u })).toBeVisible();
  await page.goBack();
  await expect(row).toBeFocused();
  await page.keyboard.press("Enter");
  // Nothing of the list is in memory after this, as when an order has been open for long.
  await page.reload();
  await page.getByRole("main").getByRole("link", { name: "Orders", exact: true }).click();
  await expect(row).toBeFocused();
  await openPage(page, "Home");
  await expect(page.getByRole("link", { name: /Orders to send/u })).toBeVisible();
  const { items } = await staff.call("orders.list", {
    show: "to_send",
    search: null,
    cursor: null,
  });
  const hoodie = items.find(({ things }) => things.some(({ title }) => title === "Team hoodie"));
  if (!hoodie) throw new Error("The hoodie should be in the packing queue.");
  await staff.call("orders.send", { id: hoodie.id, tracking: "HOOD7" });
  await page.goto(new URL(`/studio/orders/${hoodie.number}`, page.url()).href);
  await expect(page.getByText("HOOD7", { exact: true })).toBeVisible();
  await expect(page.getByRole("main")).not.toContainText(
    /£|Asha Verma|Deleted buyer|was deleted|collected/iu,
  );
});

it("changes free delivery and the tax of a product in Settings, and the next buyer gets both", async () => {
  await staff.call("invoices.save_issuer", {
    id: null,
    next: { invoice: null, credit_note: null },
    issuer: {
      legalName: "Mill Street School",
      legalForm: "",
      place: {
        line1: "12 Mill Street",
        line2: "",
        city: "Kendal",
        region: "",
        postcode: "LA9 4AB",
        country: "GB",
      },
      taxNumberName: "VAT",
      taxNumber: "GB123456789",
      otherNumbers: [],
      footer: "",
      timeZone: "Europe/London",
      yearStarts: 4,
      invoiceFormat: "INV-",
      creditFormat: "CN-",
      width: 4,
      keepsFor: 6,
      isMain: true,
      collects: [
        { place: "GB", ratesOf: { country: "GB", region: "" }, goodsUpTo: null, taxNumber: null },
      ],
    },
  });
  const { product, small } = await addJumper("School tie", 5);
  const page = await openStudio();
  const open = (path: string) => page.goto(new URL(`/studio/${path}`, page.url()).href);

  await open("settings/delivery");
  await page.getByRole("link", { name: "Royal Mail" }).click();
  await page.getByRole("textbox", { name: "Free from" }).fill("18");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Free from £18.00")).toBeVisible();

  await open("settings/tax");
  await page.getByRole("link", { name: "Another kind of goods" }).click();
  await page.getByRole("textbox", { name: "Kind of goods" }).fill("School uniform");
  await page.getByRole("textbox", { name: "Rate" }).fill("5");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("No product has it yet").last()).toBeVisible();

  await open(`content/shop%2Fproducts/${product}`);
  await page.getByRole("combobox", { name: "Kind of goods for the tax" }).click();
  await page.getByRole("option", { name: "School uniform" }).click();
  await expect(page.getByText("Published, with changes")).toBeVisible();
  await page.getByRole("button", { name: "Publish" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Publish" }).click();
  await expect(messagesOn(page)).toContainText("It's published");

  const checkout = await openCheckout([small]);
  await expect(checkout.getByText("Pay £18.00")).toBeVisible();
  await expect(checkout.getByText("£0.86")).toBeVisible();
});

it("sends two orders in a row on a phone with a scanner, and takes the second one back", async () => {
  const { small, medium } = await addJumper("Winter jumper", 5);
  await order([small, medium]);
  await order([medium]);
  const before = (await emails()).length;
  const page = await openStudio(phone);
  await page
    .getByRole("main")
    .getByRole("link", { name: /Orders to send/u })
    .click();
  await page
    .getByRole("main")
    .getByRole("link", { name: /Asha Verma/u })
    .first()
    .click();
  const first = await numberOf(page);
  const tracking = page.getByLabel("Tracking number");
  await expect(tracking).toBeFocused();
  // A scanner types fast and ends with Enter, which sends nothing yet.
  await page.keyboard.type("AB123456789GB");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Confirm handover", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");

  await confirmHandover(page);
  // The next one opens by itself, and says what was sent.
  await expect(page.getByText(`${first} is sent`)).toBeVisible();
  await expect(tracking).toBeFocused();
  const second = await numberOf(page);
  expect(second).not.toBe(first);
  await page.getByRole("button", { name: "Confirm handover", exact: true }).click();
  await confirmHandover(page);
  await expect(page.getByText(`${second} is sent`)).toBeVisible();
  await page.getByRole("button", { name: `Take back: ${second}` }).click();
  await expect(page.getByRole("heading", { level: 1, name: second })).toBeVisible();
  await expect(page.getByText("To send", { exact: true })).toBeVisible();
  // The buyers hear of it half a minute later, and only of the first one.
  await advanceTo(new Date(Date.now() + 60_000));
  expect((await emails()).slice(before)).toMatchObject([
    {
      subject: expect.stringContaining(first.toLowerCase()),
      text: expect.stringContaining("AB123456789GB"),
    },
  ]);
});

it("keeps the coat in view after sending both shirts and corrects just their tracking", async () => {
  const shirt = await addJumper("Oxford shirt", 5);
  const coat = await addJumper("Field coat", 5);
  await order([shirt.small, shirt.medium, coat.medium]);
  const { page, id } = await openOrder("Field coat");
  await page.setViewportSize(phone);
  await page.getByRole("button", { name: "Send only a part…" }).click();
  await page.getByRole("textbox", { name: "Field coat, M" }).fill("0");
  await expect(page.getByText("1 item stays here for later.")).toBeVisible();
  const path = page.url();
  const tracking = page.getByRole("textbox", { name: "Tracking number" });
  const handover = page.getByRole("button", { name: "Confirm handover" });
  await tracking.fill("SHIRT1");
  await handover.click();
  await confirmHandover(page);
  await expect(page.getByText("Part sent", { exact: true })).toBeVisible();
  expect(page.url()).toBe(path);
  const next = page.getByRole("group", { name: "To send", exact: true });
  await expect(next).toBeInViewport({ ratio: 1 });
  await expect(next).toContainText("Field coat, M");
  await expect(next).not.toContainText("Oxford shirt");
  await next.getByRole("button", { name: "Pack last parcel" }).press("Enter");
  await expect(tracking).toHaveValue("");
  await tracking.fill("COAT2");
  await handover.click();
  await confirmHandover(page, 2);
  await expect(page.getByText("COAT2", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "What to do with parcel 1" }).click();
  await page.getByRole("menuitem", { name: /Correct number/u }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox").fill("SHIRTS1");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("SHIRTS1", { exact: true })).toBeVisible();
  expect(await staff.call("orders.get", { order: id })).toMatchObject({
    status: "sent",
    parcels: [
      { tracking: "SHIRTS1", things: [{ quantity: 1 }, { quantity: 1 }] },
      { tracking: "COAT2", things: [{ quantity: 1 }] },
    ],
  });
});

it("lets staff reverse a late delivery after dismissing the alert for a replaced parcel", async () => {
  const { small } = await addJumper("Hiking socks", 3);
  await order([small]);
  const { page, id } = await openOrder("Hiking socks");
  await staff.call("orders.send", { id, tracking: "ORIGINAL" });
  await staff.call("orders.report", { id, parcel: 1, state: "lost" });
  await staff.call("orders.send_again", { id, parcel: 1 });
  await staff.call("orders.send", { id, tracking: "REPLACEMENT" });
  await staff.call("orders.report", { id, parcel: 1, state: "delivered" });
  await page.reload();
  await page.getByRole("button", { name: "I've seen it" }).click();
  await expect(page.getByRole("button", { name: "I've seen it" })).toHaveCount(0);
  await page.getByRole("button", { name: "What to do with parcel 1" }).click();
  await page.getByRole("menuitem", { name: "Correct late delivery" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Correct late delivery" })
    .click();
  await expect(page.getByText(/Late delivery reported/u)).toHaveCount(0);
  expect(await staff.call("orders.get", { order: id })).toMatchObject({
    parcels: [
      {
        state: "lost",
        lateDeliveryAt: null,
        observations: [{ state: "lost" }, { state: "delivered" }, { state: "lost", applied: true }],
      },
      { state: "sent", tracking: "REPLACEMENT" },
    ],
  });
});

it("chooses the next order on a phone while a message says that the last one is delivered", async () => {
  const { small } = await addJumper("School scarf", 5);
  await order([small]);
  await order([small]);
  const asked = { show: "to_send", search: null, cursor: null, limit: 100 } as const;
  const { items } = await staff.call("orders.list", asked);
  const scarves = items.filter(({ things }) =>
    things.some(({ title }) => title === "School scarf"),
  );
  for (const { id } of scarves) await staff.call("orders.send", { id, tracking: null });
  const [first = "", next = ""] = scarves.map(({ number }) => number ?? "");
  const page = await openStudio(phone);
  await page.goto(new URL("/studio/orders?list=sent", page.url()).href);
  const choose = (number: string) =>
    page.getByRole("checkbox", { name: new RegExp(`${number}\\b`, "u") }).click();
  await choose(first);
  await page.getByRole("button", { name: "Mark 1 as delivered" }).click();
  const message = messagesOn(page).getByRole("listitem").filter({ hasText: "1 order" });
  await expect(message).toBeVisible();
  await choose(next);
  const buttons = page.getByRole("region", { name: "Selected rows" });
  await expect(buttons).toBeVisible();
  await expect
    .poll(async () => {
      const [above, below] = await Promise.all([message.boundingBox(), buttons.boundingBox()]);
      return above && below && above.y + above.height <= below.y;
    })
    .toBe(true);
});

it("sends an order with the last of two scans", async () => {
  const { small } = await addJumper("Grey scarf", 1);
  await order([small]);
  const { page, id, name } = await openOrder("Grey scarf");
  await expect(page.getByLabel("Tracking number")).toBeFocused();
  for (const scanned of ["WRONG1", "RIGHT2"]) {
    await page.keyboard.type(scanned);
    await page.keyboard.press("Enter");
  }
  await expect(page.getByLabel("Tracking number")).toHaveValue("RIGHT2");
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await page.keyboard.press("Enter");
  await confirmHandover(page);
  await expect(page.getByText(`${name} is sent`)).toBeVisible();
  expect(await staff.call("orders.get", { order: id })).toMatchObject({
    status: "sent",
    parcels: [{ tracking: "RIGHT2" }],
  });
});

it("keeps damaged units of the same size off sale when staff resume a return", async () => {
  const { product, small } = await addJumper("Cotton vest", 5);
  await order([small, small, small]);
  const { page, id } = await openOrder("Cotton vest");
  await staff.call("orders.send", { id, tracking: "VESTS" });
  await page.reload();
  await page.getByRole("link", { name: "Return or refund" }).click();
  await page.getByRole("link", { name: "The customer sent items back" }).click();
  await page.getByRole("textbox", { name: /Received .* Cotton vest/u }).fill("2");
  await page.getByRole("textbox", { name: /Set aside .* Cotton vest/u }).fill("1");
  await page.getByRole("radio", { name: "Decide later" }).click();
  await page.getByRole("button", { name: "Save inspection" }).click();
  await expect(page.getByRole("heading", { name: "Inspection saved · Parcel 1" })).toBeVisible();
  await expect(page.getByText("1 back in stock, 1 set aside")).toBeVisible();
  expect(await stockOf(product)).toEqual({ S: 3, M: 5 });
  await page.reload();
  await page.getByRole("link", { name: "Review refund" }).click();
  await expect(page.getByRole("button", { name: "Refund £36.00" })).toBeVisible();
  await page.getByRole("link", { name: "Return or refund" }).click();
  await page.getByRole("link", { name: "The customer sent items back" }).click();
  await expect(page.getByRole("combobox", { name: /Condition .* Cotton vest/u })).toHaveText(
    "Not received",
  );
});

it("decides about a parcel that came back with a torn piece", async () => {
  const { product, small, medium } = await addJumper("Silk shawl", 4);
  await order([small, medium]);
  const { page, id, name } = await openOrder("Silk shawl");
  await staff.call("orders.send", { id, tracking: "AB9" });
  await page.reload();
  const choose = async (name: string) => {
    await page.getByRole("button", { name: "What to do with parcel 1" }).click();
    await page.getByRole("menuitem", { name }).click();
  };
  await choose("The buyer refused it");
  await expect(page.getByText(/^Refused at the door/u)).toBeVisible();
  await choose("It came back…");
  const dialog = page.getByRole("dialog", { name: "Parcel 1 came back" });
  await dialog.getByRole("textbox", { name: "Silk shawl, S" }).fill("1");
  await dialog.getByRole("button", { name: "Save" }).click();

  await openPage(page, "Home");
  await page.getByRole("link", { name: `A parcel of ${name.toLowerCase()} came back` }).click();
  await page.getByRole("link", { name: "Review the inspection" }).click();
  await page.getByRole("radio", { name: "Review replacement" }).click();
  await page.getByRole("button", { name: "Review replacement" }).click();
  await page.getByRole("combobox", { name: "Reported reason" }).click();
  await page.getByRole("option", { name: "Parcel damaged" }).click();
  await page.getByRole("button", { name: "Create replacement" }).click();
  await expect(page.getByText("Replacement for parcel 1 · Parcel damaged")).toBeVisible();
  await expect(page.getByText("To send", { exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Tracking number" })).toBeVisible();
  // Another one goes to the buyer for the torn one.
  expect(await stockOf(product)).toEqual({ S: 2, M: 3 });
});

it("sends many orders with one scan after the other, and takes all of them back", async () => {
  const { small } = await addJumper("Blue cap", 9);
  await order([small]);
  await order([small]);
  const page = await openStudio();
  await openPage(page, "Orders");
  await page.getByRole("checkbox", { name: /all/iu }).first().click();
  await page.getByRole("button", { name: /^Send \d+$/u }).click();
  await expect(page.getByRole("heading", { level: 1, name: /^Send \d+ orders$/u })).toBeVisible();
  const fields = page.getByRole("textbox", { name: /^Tracking number of order/u });
  await expect(fields.first()).toBeFocused();
  const count = await fields.count();
  const send = page.getByRole("button", { name: `Review ${count} selected` });
  for (let parcel = 1; parcel <= count; parcel += 1) {
    await page.keyboard.type("AB1");
    await page.keyboard.press("Enter");
  }
  await expect(send).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByText("This number is there twice.")).toHaveCount(count);
  for (const field of await fields.all()) await field.fill("");
  await fields.last().fill("AB2");
  await send.click();
  await expect(page.getByText(/Buyers can’t follow/u)).toBeVisible();
  await page.getByRole("button", { name: "Confirm collection" }).click();
  await expect(page.getByText("All selected parcels recorded.")).toBeVisible();
  await page.getByRole("button", { name: /^Take back/u }).click();
  await expect(page.getByRole("checkbox", { name: /Blue cap/u })).toHaveCount(2);
});

it("fills in nothing from a column with more lines than there are orders", async () => {
  const { small } = await addJumper("Green cap", 2);
  await order([small]);
  await order([small]);
  const page = await openStudio();
  await openPage(page, "Orders");
  await chooseToSend(page, /Green cap/u, 2);
  const fields = page.getByRole("textbox", { name: /^Tracking number of order/u });
  await expect(fields).toHaveCount(2);
  await paste(fields.first(), "Tracking number\r\nA1\r\nA2\r\n");
  await expect(page.getByText("There are 3 numbers for 2 orders.")).toBeVisible();
  await expect(fields.first()).toHaveValue("");
  await expect(fields.last()).toHaveValue("");
  await paste(fields.first(), "A1\r\nA2\r\n");
  await expect(fields.first()).toHaveValue("A1");
  await expect(fields.last()).toHaveValue("A2");
});

it("retries only the missing handover reply and keeps later orders out of the batch", async () => {
  const { small } = await addJumper("Waxed hat", 5);
  await order([small]);
  await order([small]);
  const page = await openStudio();
  await openPage(page, "Orders");
  await chooseToSend(page, /Waxed hat/u, 2);
  const fields = page.getByRole("textbox", { name: /^Tracking number of order/u });
  await paste(fields.first(), "HAT1\nHAT2");
  await page.getByRole("button", { name: "Review 2 selected" }).click();
  await expect(page.getByRole("heading", { name: "Confirm batch handover" })).toBeVisible();
  await order([small]);
  let dropped = false;
  await page.route("**/staff/call", async (route) => {
    const data = route.request().postData() ?? "";
    if (!data.includes("orders.send")) return route.continue();
    if (data.includes("HAT2") && !dropped) {
      dropped = true;
      await route.fetch();
      return route.abort("connectionreset");
    }
    return route.continue();
  });
  await page.getByRole("button", { name: "Confirm collection" }).click();
  await expect(page.getByText("Update failed")).toHaveCount(1);
  await page.route("**/staff/call", (route) => {
    const data = route.request().postData() ?? "";
    return data.includes("orders.send") && !data.includes("HAT2")
      ? route.abort()
      : route.fallback();
  });
  await page.getByRole("button", { name: /Retry #/u }).click();
  await expect(page.getByText("All selected parcels recorded.")).toBeVisible();
  await page.getByRole("link", { name: "Back to orders" }).click();
  await expect(page.getByRole("checkbox", { name: /Waxed hat/u })).toHaveCount(1);
  const { items } = await staff.call("orders.list", {
    show: "all",
    search: null,
    cursor: null,
    limit: 100,
  });
  const hats = items.filter(({ things }) => things.some(({ title }) => title === "Waxed hat"));
  const orders = await Promise.all(hats.map(({ id }) => staff.call("orders.get", { order: id })));
  const tracking = orders.flatMap(({ parcels }) => parcels.map(({ tracking }) => tracking));
  expect(tracking).toHaveLength(2);
  expect(new Set(tracking)).toEqual(new Set(["HAT1", "HAT2"]));
  expect(orders.filter(({ status }) => status === "to_send")).toHaveLength(1);
});

it("takes back what it can of many, and names the orders that a colleague has changed", async () => {
  const { small } = await addJumper("Red cap", 6);
  for (let one = 1; one <= 6; one += 1) await order([small]);
  const page = await openStudio();
  await openPage(page, "Orders");
  await chooseToSend(page, /Red cap/u, 6);
  await paste(
    page.getByRole("textbox", { name: /^Tracking number of order/u }).first(),
    "R1\nR2\nR3\nR4\nR5\nR6",
  );
  await page.getByRole("button", { name: "Review 6 selected" }).click();
  await page.getByRole("button", { name: "Confirm collection" }).click();
  await expect(page.getByText("All selected parcels recorded.")).toBeVisible();
  const list = async (show: "sent" | "to_send") => {
    const asked = { show, search: null, cursor: null, limit: 100 } as const;
    const { items } = await staff.call("orders.list", asked);
    return items.filter(({ things }) => things.some(({ title }) => title === "Red cap"));
  };
  const [last, ...others] = await list("sent");
  for (const { id } of others)
    await staff.call("orders.report", { id, parcel: null, state: "delivered" });
  await page.getByRole("button", { name: /^Take back/u }).click();

  const answer = page.getByRole("main").getByRole("alert");
  await expect(answer).toContainText("5 orders weren't taken back");
  await expect(answer).toContainText("1 order waits again.");
  const named = await answer.getByRole("link").allTextContents();
  expect(new Set(named)).toEqual(new Set(others.map(({ number }) => number)));
  expect((await list("to_send")).map(({ id }) => id)).toContain(last?.id);
});

const loseRefundQuote = (page: Page) =>
  page.route("**/staff/call", (route) =>
    route.request().postData()?.includes('"orders.prepare_cancel"')
      ? route.abort("connectionreset")
      : route.continue(),
  );

it("leaves an item out without a refund only by choice when the balance is unavailable", async () => {
  const { small, medium, product } = await addJumper("School blazer", 3);
  await order([small, medium]);
  const { page, id } = await openOrder("School blazer");
  await page.setViewportSize(phone);
  await loseRefundQuote(page);
  await page.getByRole("button", { name: "More actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Leave something out…" }).click();
  const dialog = page.getByRole("dialog", { name: "Leave something out" });
  const quantity = dialog.getByRole("textbox", { name: "School blazer, S" });
  await quantity.fill("1");
  const keep = dialog.getByRole("radio", { name: "No refund" });
  await expect(dialog.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(keep).not.toBeChecked();
  await expect(dialog.getByRole("button", { name: "Save" })).toHaveCount(0);
  await quantity.press("Enter");
  await expect(dialog).toBeVisible();
  expect(await stockOf(product)).toEqual({ S: 2, M: 2 });

  await keep.click();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  expect(await stockOf(product)).toEqual({ S: 3, M: 2 });
  expect(await staff.call("orders.get", { order: id })).toMatchObject({ refunded: null });
});

it("rechecks the refund for a lost parcel when refreshing the previous quote fails", async () => {
  const { small, medium } = await addJumper("School shoes", 3);
  await order([small, medium]);
  const { page, id } = await openOrder("School shoes");
  const { lines, payment } = await staff.call("orders.get", { order: id });
  const shoes = lines.find((line) => line.variant === small);
  if (!shoes || !payment) throw new Error("Expected a paid order for shoes");
  await staff.call("orders.send", {
    id,
    tracking: "SHOES",
    items: [{ line: shoes.id, quantity: 1 }],
  });
  await staff.call("orders.report", { id, parcel: 1, state: "lost" });
  await page.reload();
  const cancel = page.getByRole("button", { name: "Cancel these items…" });
  await cancel.click();
  const dialog = page.getByRole("dialog", { name: "Cancel what was in the parcel" });
  const refund = dialog.getByRole("button", { name: "Refund £18.00" });
  await expect(refund).toBeEnabled();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();

  const once = crypto.randomUUID();
  const { left, seen } = await staff.call("money.prepare_refund", { payment, once, left: null });
  const amount = { $money: [3000, "GBP"] } as const;
  await staff.call("money.refund", { payment, once, left, seen, keep: true, amount });
  await settle();
  await loseRefundQuote(page);
  await cancel.click();
  const retry = dialog.getByRole("button", { name: "Try again" });
  await expect(retry).toBeVisible();
  await expect(refund).toHaveCount(0);
  await expect(dialog.getByRole("radio", { name: "No refund" })).not.toBeChecked();

  await page.unroute("**/staff/call");
  await retry.press("Enter");
  await dialog.getByRole("button", { name: "Refund £9.95" }).press("Enter");
  await expect(dialog).toBeHidden();
  await settle();
  expect(await staff.call("money.payment", { id: payment })).toMatchObject({
    left: { $money: [0, "GBP"] },
  });
});

it("leaves one of two items out with its money, and cancels the rest", async () => {
  const { product, small, medium } = await addJumper("Rain coat", 3);
  await order([small, medium]);
  const page = await openStudio();
  await openPage(page, "Orders");
  await page
    .getByRole("link", { name: /Asha Verma/u })
    .last()
    .click();
  const choose = async (name: string) => {
    await page.getByRole("button", { name: "More actions", exact: true }).click();
    await page.getByRole("menuitem", { name }).click();
  };
  await choose("Leave something out…");
  const dialog = page.getByRole("dialog", { name: "Leave something out" });
  await dialog.getByRole("textbox", { name: "Rain coat, S" }).fill("1");
  await expect(dialog).toContainText("£18.00 goes back to Asha Verma, and £21.95 stays with you.");
  // Until the price of another choice is there, nobody can give back the one before.
  const { promise: answered, resolve: answer } = Promise.withResolvers<void>();
  await page.route("**/staff/call", async (route) => {
    if (!route.request().postData()?.includes("orders.price_of")) return route.continue();
    await answered;
    return route.abort("connectionreset");
  });
  await dialog.getByRole("textbox", { name: "Rain coat, M" }).fill("1");
  await expect(dialog.getByRole("button", { name: "Refund", exact: true })).toBeDisabled();
  answer();
  const retry = dialog.getByRole("button", { name: "Try again" });
  await expect(retry).toBeVisible();
  await expect(dialog.getByRole("button", { name: /^Refund/u })).toHaveCount(0);
  await page.unroute("**/staff/call");
  await retry.click();
  await expect(dialog.getByRole("button", { name: "Refund £36.00" })).toBeEnabled();
  await dialog.getByRole("textbox", { name: "Rain coat, M" }).fill("0");
  await dialog.getByRole("button", { name: "Refund £18.00" }).click();
  await expect(
    page.getByText("left this out and asked for £18.00 to go back: Rain coat, S."),
  ).toBeVisible();
  expect(await stockOf(product)).toEqual({ S: 3, M: 2 });

  await choose("Cancel order…");
  const question = page.getByRole("dialog", { name: /^Cancel order/u });
  await expect(question).toContainText(
    "£21.95 goes back to Asha Verma. Everything in it goes back into the stock.",
  );
  await question.getByRole("button", { name: "Refund and cancel" }).click();
  await expect(page.getByText("Cancelled", { exact: true })).toBeVisible();
  expect(await stockOf(product)).toEqual({ S: 3, M: 3 });
});

it("finds a guest who has bought, and what else they are to the shop", async () => {
  const beret = await addJumper("Beret", 3);
  const gloves = await addJumper("Wool gloves", 3);
  await order([beret.small, beret.small]);
  await order([gloves.medium]);
  await sendEnquiry({ name: "Asha", email: "Buyer@Home.example", message: "Do you sell gloves?" });
  const page = await openStudio();
  await openPage(page, "People");
  await page.getByRole("checkbox", { name: "Asha Verma" }).click();
  await page.getByRole("button", { name: "Put into a group…" }).click();
  const dialog = page.getByRole("dialog", { name: "Put 1 into a group" });
  await dialog.getByLabel("Name").fill("Wholesale");
  await dialog.getByRole("button", { name: "Put into the group" }).click();
  await page.getByRole("link", { name: "Groups" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "Wholesale" })).toContainText(
    "1 person",
  );
  await page.getByRole("link", { name: "Wholesale" }).click();
  await page.getByRole("link", { name: "Asha Verma" }).click();

  const main = page.getByRole("main");
  await expect(main.getByRole("list", { name: "Enquiries" })).toContainText("Asha");
  await expect(main.getByRole("link", { name: "Wholesale" })).toBeVisible();
  const history = main.getByRole("group", { name: "Customer history" });
  const orders = history.getByRole("list", { name: /^Order \d/u });
  await expect(orders.getByRole("link", { name: /Wool gloves, M/u })).toBeVisible();
  await orders.getByRole("link", { name: /Beret, S × 2/u }).press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: /^Order \d/u })).toBeVisible();
  await expect(main.getByRole("list", { name: "Items" })).toContainText("Beret, S");
  await expect(main.getByRole("link", { name: "Asha Verma", exact: true })).toHaveAttribute(
    "href",
    /\/people\//u,
  );
});

it("saves only the counts still in the product draft while the other sizes remain on sale", async () => {
  const { product, small } = await addJumper("Wool jumper", 5);
  const page = await openStudio();
  await openPage(page, "Products", "All products");
  await page.getByRole("link", { name: "Wool jumper", exact: true }).click();
  await page.getByLabel("M, In stock").fill("42");
  await page.getByLabel("S, In stock").fill("7");
  await page.getByLabel("S, Price", { exact: true }).fill("21");
  await page.getByRole("button", { name: "Remove M", exact: true }).click();
  const save = page.getByRole("button", { name: "Save prices and stock" });
  await save.click();
  await expect(save).toBeHidden();
  expect(await stockOf(product)).toEqual({ S: 7, M: 5 });
  expect(await staff.call("shop.prices", { products: [product] })).toContainEqual(
    expect.objectContaining({ variant: small, price: { $money: [2100, "GBP"] } }),
  );
});

it("keeps a new product's first stock count after reopening the unpriced draft", async () => {
  const page = await openStudio(phone);
  await openPage(page, "Products", "All products");
  await page.getByRole("link", { name: "New product" }).first().click();
  await page.getByLabel("Name", { exact: true }).fill("Hat");
  const count = page.getByLabel("How many are there?", { exact: true });
  await count.fill("19");
  const save = page.getByRole("button", { name: "Save stock" });
  await save.click();
  await expect(save).toBeHidden();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await page.reload();
  await expect(count).toHaveValue("19");
});

it("keeps each colour's prices when a second size goes on sale", async ({ onTestFinished }) => {
  const page = await openStudio();
  onTestFinished(() => page.context().close());
  await openPage(page, "Products", "All products");
  await page.getByRole("link", { name: "New product" }).first().click();
  await page.getByLabel("Name", { exact: true }).fill("Scarf");
  const add = async (choice: string, values: readonly string[]) => {
    await page.getByRole("button", { name: "Add sizes or colours" }).click();
    await page.getByRole("menuitem", { name: choice }).click();
    for (const value of values) {
      await page.keyboard.type(value);
      await page.keyboard.press("Enter");
    }
  };
  await add("Size", ["Short"]);
  await add("Colour", ["Moss", "Rust"]);
  await page.getByLabel("All, Price").fill("30");
  await page.getByLabel("Short, Rust, Price").fill("35");
  await page.getByRole("button", { name: "More about Short, Rust" }).click();
  await page.getByRole("menuitem", { name: "Recommended price" }).click();
  await page.getByLabel("Short, Rust, Recommended price").fill("42");
  const size = page.getByRole("textbox", { name: "Add to Size" });
  await size.fill("Long");
  await size.press("Enter");
  await page.getByLabel("Short, Moss, In stock").fill("4");
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: /^Publish/u });
  await expect(dialog).toContainText(
    "Not counted: Short, Rust, Long, Moss, and Long, Rust. Nobody can buy it before you count it.",
  );
  await dialog.getByRole("button", { name: "Publish" }).click();
  await expect(messagesOn(page).getByText("It's published")).toBeVisible();
  const selling = page.getByRole("group", { name: "Where it sells" });
  await expect(selling).toContainText("Buyers can buy 1 of 4 variants now.");

  const id = page.url().split("/").at(-1) ?? "";
  const prices = await staff.call("shop.prices", { products: [id] });
  const byVariant = new Map(prices.map((one) => [one.variant, one]));
  const stock = await staff.call("stock.of", { products: [id] });
  expect(
    stock.map(({ variant, options }) => {
      const price = byVariant.get(variant);
      return [options, price?.price?.$money, price?.recommended?.$money ?? null];
    }),
  ).toEqual([
    [{ Size: "Short", Colour: "Moss" }, [3000, "GBP"], null],
    [{ Size: "Short", Colour: "Rust" }, [3500, "GBP"], [4200, "GBP"]],
    [{ Size: "Long", Colour: "Moss" }, [3000, "GBP"], null],
    [{ Size: "Long", Colour: "Rust" }, [3500, "GBP"], [4200, "GBP"]],
  ]);
  expect(stock).toMatchObject([
    { options: { Size: "Short", Colour: "Moss" }, free: 4, isCounted: true },
    { isCounted: false },
    { isCounted: false },
    { isCounted: false },
  ]);
  await selling.getByRole("link", { name: "Count it, Long, Rust" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Scarf, Long, Rust" })).toBeVisible();
});

it("keeps comma-containing colours and finishes separate when offering a style again", async () => {
  const page = await openStudio();
  await openPage(page, "Products", "All products");
  await page.getByRole("link", { name: "New product" }).first().click();
  await page.getByLabel("Name", { exact: true }).fill("Glazed bowl");
  const add = page.getByRole("button", { name: "Add sizes or colours" });
  await add.click();
  await page.getByRole("menuitem", { name: "Colour" }).click();
  await page.keyboard.type("Blue, Grey");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Blue");
  await page.keyboard.press("Enter");
  await add.click();
  await page.getByRole("menuitem", { name: "Something else" }).click();
  await page.keyboard.type("Finish");
  await page.keyboard.press("Enter");
  await paste(page.getByLabel("Add to Finish"), "Matte\nGrey, Matte");
  const first = '"Blue, Grey", Matte';
  const second = 'Blue, "Grey, Matte"';
  await page.getByLabel(`${first}, Price`, { exact: true }).fill("16");
  await page.getByLabel(`${second}, Price`, { exact: true }).fill("25");
  await page.getByLabel(`${second}, In stock`).fill("5");
  const remove = async () => {
    await page.getByRole("button", { name: `More about ${second}` }).click();
    await page.getByRole("menuitem", { name: `Don't offer ${second}` }).click();
  };
  await remove();
  await messagesOn(page).getByRole("button", { name: "Undo" }).click();
  await expect(page.getByLabel(`${second}, In stock`)).toHaveValue("5");
  await remove();
  await page.getByRole("button", { name: `Offer ${second}` }).press("Enter");
  await expect(page.getByLabel(`${first}, Price`, { exact: true })).toHaveValue("16.00");
  await expect(page.getByLabel(`${second}, In stock`)).toHaveValue("");
});

it("offers one of 10,000 combinations on a phone and keeps it after reopening the draft", async () => {
  const variants = Array.from({ length: 20 }, (_, at) => ({
    id: crypto.randomUUID(),
    options: [
      { name: "Colour", value: `Colour ${at % 10}` },
      { name: "Finish", value: `Finish ${(at + Math.floor(at / 10)) % 10}` },
      { name: "Size", value: `Size ${at % 10}` },
      { name: "Material", value: `Material ${at % 10}` },
    ],
  }));
  await staff.call("content.save_draft", {
    collection: "shop/products",
    id: crypto.randomUUID(),
    revision: null,
    seo: null,
    language: "en-GB",
    values: { title: "Made to order", variants },
  });
  const page = await openStudio(phone);
  await openPage(page, "Products", "All products");
  await page.getByRole("link", { name: "Made to order", exact: true }).click();
  const offer = page.getByRole("button", { name: "Offer this combination" });
  const choose = async (name: string, value: number) => {
    await page.getByRole("combobox", { name, exact: true }).click();
    await page.getByRole("option", { name: `${name} ${value}`, exact: true }).click();
  };
  await choose("Colour", 9);
  await choose("Finish", 0);
  await choose("Size", 9);
  await expect(offer).toBeDisabled();
  await choose("Material", 9);
  await expect(page.getByText("Already offered")).toBeVisible();
  await expect(offer).toBeDisabled();
  await choose("Material", 8);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(phone.width);
  await offer.press("Enter");
  await expect(offer).toBeDisabled();
  const price = page.getByLabel("Colour 9, Finish 0, Size 9, Material 8, Price", { exact: true });
  await expect(price).toBeVisible();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await page.reload();
  await expect(price).toBeVisible();
});

it("distinguishes the same two finishes on a draft and a published product in Edit prices", async () => {
  const style = (colour: string, finish: string) => ({
    id: crypto.randomUUID(),
    options: [
      { name: "Colour", value: colour },
      { name: "Finish", value: finish },
    ],
  });
  const products = ["Bowl", "Jug"].map((title) => ({
    id: crypto.randomUUID(),
    title,
    matte: style("Blue, Grey", "Matte"),
    greyMatte: style("Blue", "Grey, Matte"),
  }));
  for (const { id, title, matte, greyMatte } of products) {
    const entry = { id, collection: "shop/products" };
    const variants = [matte, greyMatte];
    const { revision } = await staff.call("content.save_draft", {
      ...entry,
      language: "en-GB",
      revision: null,
      seo: null,
      values: { title, variants },
    });
    await staff.call("shop.set_prices", {
      changes: variants.map(({ id: variant }) => ({
        product: id,
        variant,
        price: { from: null, to: { $money: [1800, "GBP"] } },
      })),
    });
    if (title === "Bowl")
      await staff.call("content.publish", { ...entry, languages: ["en-GB"], revision });
  }

  const page = await openStudio();
  await openPage(page, "Products", "All products");
  await page.getByRole("button", { name: "Edit prices" }).click();
  for (const { title } of products) {
    await page
      .getByLabel(`${title}, "Blue, Grey", Matte, Regular price · Main market, GBP`, {
        exact: true,
      })
      .fill("21");
    await page
      .getByLabel(`${title}, Blue, "Grey, Matte", Regular price · Main market, GBP`, {
        exact: true,
      })
      .fill("25");
  }
  await page.getByRole("button", { name: "Save prices" }).click();
  await expect(page.getByRole("button", { name: "Done", exact: true })).toBeVisible();
  const saved = await staff.call("shop.prices", { products: products.map(({ id }) => id) });
  const prices = new Map(saved.map(({ variant, price }) => [variant, price?.$money]));
  for (const { matte, greyMatte } of products) {
    expect(prices.get(matte.id)).toEqual([2100, "GBP"]);
    expect(prices.get(greyMatte.id)).toEqual([2500, "GBP"]);
  }
});

it("sets prices for several products in the list without republishing them", async () => {
  const first = await addJumper("Shetland jumper", 4);
  const second = await addJumper("Fair Isle jumper", 5);
  const page = await openStudio();
  await openPage(page, "Products", "All products");
  await page.getByRole("button", { name: "Edit prices" }).click();
  const shetland = page.getByLabel("Shetland jumper, S, Regular price");
  await paste(shetland, "€23.50\n24");
  await expect(page.getByText("Paste one price per row")).toBeVisible();
  await expect(shetland).toHaveValue("18.00");
  await paste(shetland, "£1,250\n£1,024.50");
  await page.getByLabel("Fair Isle jumper, M, Regular price").fill("26");
  await page.getByRole("button", { name: "Save prices" }).click();
  await expect(page.getByRole("button", { name: "Done", exact: true })).toBeVisible();
  const prices = await staff.call("shop.prices", { products: [first.product, second.product] });
  expect(
    Object.fromEntries(prices.map(({ variant, price }) => [variant, price?.$money?.[0]])),
  ).toEqual({
    [first.small]: 125_000,
    [first.medium]: 102_450,
    [second.small]: 1800,
    [second.medium]: 2600,
  });
});

it("edits main market prices while filtering products by availability in another GBP market", async () => {
  const { product, small } = await addJumper("Linen jumper", 5);
  await staff.call("pricing.save_market", {
    id: "je",
    name: "Jersey",
    currency: "GBP",
    countries: ["JE"],
    revision: 0,
  });
  await staff.call("pricing.set_prices", {
    market: "je",
    changes: [{ product, variant: small, price: { from: null, to: { $money: [2400, "GBP"] } } }],
  });
  const sale = await staff.call("pricing.save_list", {
    id: "weekend",
    name: "Weekend",
    market: "default",
    group: null,
    revision: 0,
    from: null,
    until: null,
    prices: [{ variant: small, price: { $money: [1500, "GBP"] } }],
  });
  const page = await openStudio();
  await openPage(page, "Products", "All products");
  await page.getByRole("button", { name: "Filter", exact: true }).click();
  await page.getByRole("combobox", { name: "What buyers can do" }).click();
  await page.getByRole("option", { name: "Can be bought in Jersey" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("columnheader", { name: "For buyers in Jersey" })).toBeVisible();
  await expect(
    page.getByRole("columnheader", { name: "Regular price · Main market, GBP" }),
  ).toBeVisible();
  await page.setViewportSize({ ...phone, width: 320 });
  await expect(page.getByText("Regular price · Main market, GBP ·", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  const edit = page.getByRole("button", { name: "Edit prices · Main market, GBP" });
  await expect(edit).toBeInViewport({ ratio: 1 });
  await edit.press("Enter");
  const price = page.getByLabel("Linen jumper, S, Regular price · Main market, GBP");
  await expect(price).toHaveValue("18.00");
  await price.fill("21");
  await price.press("Enter");
  await expect(page.getByLabel("Linen jumper, M, Regular price · Main market, GBP")).toBeFocused();
  const save = page.getByRole("button", { name: "Save prices · Main market, GBP" });
  await expect(save).toBeInViewport({ ratio: 1 });
  await save.press("Enter");
  await expect(page.getByRole("button", { name: "Done", exact: true })).toBeVisible();
  const priceIn = async (market: string) =>
    (await staff.call("shop.prices", { market, products: [product] })).find(
      ({ variant }) => variant === small,
    )?.price?.$money;
  expect(await priceIn("default")).toEqual([2100, "GBP"]);
  expect(await priceIn("je")).toEqual([2400, "GBP"]);

  const during = await openCheckout([small]);
  await expect(during.getByText("£15.00", { exact: true })).toBeVisible();
  await staff.call("pricing.archive_list", { id: sale.id, revision: sale.revision });
  const after = await openCheckout([small]);
  await expect(after.getByText("£21.00", { exact: true })).toBeVisible();
});

it.each([
  { call: "staff.views", product: "Rain jacket" },
  { call: "orders.waiting", product: "Rain boots" },
])("retries a failed first load of $call without leaving Orders", async ({ call, product }) => {
  const { small } = await addJumper(product, 1);
  await order([small]);
  const page = await openStudio(phone);
  await page.route("**/staff/call", (route) =>
    route.request().postData()?.includes(`"${call}"`) ? route.abort() : route.continue(),
  );
  await openPage(page, "Orders");
  const retry = page.getByRole("button", { name: "Try again" });
  await expect(retry).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "Orders" }).getByRole("link", { name: "Sales" }),
  ).toBeVisible();
  await page.unroute("**/staff/call");
  await retry.click();
  await expect(page.getByRole("row").filter({ hasText: product })).toBeVisible();
});

it("opens the products and adds delivery for the market that needs them", async () => {
  const { product, small, medium } = await addJumper("Cotton shirt", 5);
  const priced = await addJumper("Denim jacket", 0);
  await addJumper("Wool coat", 5);
  await settle();
  await staff.call("pricing.save_market", {
    id: "mu",
    name: "Mauritius",
    currency: "MUR",
    countries: ["MU"],
    revision: 0,
  });
  const page = await openStudio(phone);
  const market = new URL("/studio/settings/markets/mu", page.url()).href;
  const products = page.getByRole("link", { name: "Open the products" });
  const shirt = page.getByRole("link", { name: "Cotton shirt", exact: true });
  await page.goto(market);
  await products.click();
  await expect(page.getByRole("columnheader", { name: "For buyers in Mauritius" })).toBeVisible();
  await expect(shirt).toBeVisible();
  await expect(page.getByRole("button", { name: /Edit prices/u })).toHaveCount(0);

  await staff.call("pricing.set_prices", {
    market: "mu",
    changes: [
      { product, variant: small },
      { product: priced.product, variant: priced.small },
      { product: priced.product, variant: priced.medium },
    ].map((item) => ({ ...item, price: { from: null, to: { $money: [95000, "MUR"] } } })),
  });
  await page.goto(market);
  await products.click();
  const coat = page.getByRole("link", { name: "Wool coat", exact: true });
  await expect(coat).toBeVisible();
  await expect(page.getByRole("link", { name: "Denim jacket", exact: true })).toHaveCount(0);
  await expect(page.getByRole("row").filter({ hasText: "Cotton shirt" })).toContainText(
    "No price for M",
  );
  await shirt.click();
  await expect(page.getByRole("combobox", { name: "Prices for buyers in" })).toHaveText(
    "Mauritius, MUR",
  );
  await page.getByRole("button", { name: "Set a price: Mauritius" }).click();
  const price = page.getByLabel("M, Price", { exact: true });
  await expect(price).toBeFocused();
  await price.fill("975");
  await page.getByRole("button", { name: "Save prices", exact: true }).click();
  await expect(page.getByRole("button", { name: "Set a price: Mauritius" })).toHaveCount(0);
  await page.getByRole("main").getByRole("link", { name: "Products", exact: true }).click();
  await expect(coat).toBeVisible();
  await expect(shirt).toHaveCount(0);
  expect(await staff.call("shop.prices", { products: [product], market: "mu" })).toContainEqual(
    expect.objectContaining({ variant: medium, price: { $money: [97500, "MUR"] } }),
  );
  await page.goto(market);
  await page.getByRole("link", { name: "Add a delivery" }).click();
  await page.getByLabel("Name (English)", { exact: true }).fill("Our drivers");
  await page.getByLabel("Price", { exact: true }).fill("150");
  await page.getByLabel("Free from", { exact: true }).fill("2000");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("link", { name: "Our drivers" })).toBeVisible();
  expect(await staff.call("shop.deliveries", { market: "mu" })).toMatchObject([
    {
      goesTo: ["MU"],
      price: { by: "order", price: { $money: [15000, "MUR"] } },
      freeFrom: { $money: [200000, "MUR"] },
    },
  ]);
});

it("opens a market from the payment method for its currency", async () => {
  await staff.call("pricing.save_market", {
    id: "rodrigues",
    name: "Rodrigues",
    currency: "MUR",
    countries: ["MU"],
    revision: 0,
  });
  const page = await openStudio(phone);
  await page.goto(new URL("/studio/settings/ways", page.url()).href);
  const market = (currency: string) =>
    page
      .getByRole("group", { name: `Online in ${currency}` })
      .getByRole("link", { name: "Rodrigues" });
  await expect(market("MUR")).toBeVisible();
  await expect(market("GBP")).toHaveCount(0);
  await market("MUR").click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Rodrigues");
});

it("leaves the order in the queue if a batch includes more than the printed slip", async () => {
  const { small } = await addJumper("Packing gloves", 3);
  await order([small, small]);
  await order([small]);
  const { items } = await staff.call("orders.list", {
    show: "to_send",
    search: null,
    cursor: null,
    limit: 100,
  });
  const pair = items.find(
    ({ things }) => things[0]?.title === "Packing gloves" && things[0].quantity === 2,
  );
  if (!pair) throw new Error("Missing order for two pairs of gloves");
  const {
    lines: [line],
  } = await staff.call("orders.get", { order: pair.id });
  if (!line) throw new Error("Missing gloves");
  await staff.call("orders.slips", {
    orders: [pair.id],
    only: { items: [{ line: line.id, quantity: 1 }] },
  });
  const page = await openStudio();
  await openPage(page, "Orders");
  await chooseToSend(page, /Packing gloves/u, 2);
  await page.getByRole("button", { name: "Review 2 selected" }).click();
  await page.getByRole("button", { name: "Confirm collection" }).click();
  await expect(page.getByText(/print a new slip/u)).toBeVisible();
  expect(await staff.call("orders.get", { order: pair.id })).toMatchObject({
    status: "to_send",
    parcels: [],
  });
});

it("sends one tracking email when staff retry a resend after losing the reply", async () => {
  const { small } = await addJumper("Island hat", 1);
  await order([small]);
  const { page, id } = await openOrder("Island hat");
  const { parcel } = await staff.call("orders.send", { id, tracking: "HAT99" });
  await settle();
  await staff.call("orders.correct_tracking", {
    id,
    parcel,
    tracking: "ISLAND1",
    tellBuyer: false,
  });
  await page.reload();
  const resend = async () => {
    await page.getByRole("button", { name: "What to do with parcel 1" }).click();
    await page.getByRole("menuitem", { name: /Correct number/u }).click();
  };
  await resend();
  const dialog = page.getByRole("dialog");
  const save = dialog.getByRole("button", { name: "Save" });
  let dropped = false;
  await page.route("**/staff/call", async (route) => {
    if (dropped || !route.request().postData()?.includes("orders.correct_tracking"))
      return route.continue();
    dropped = true;
    await route.fetch();
    return route.abort("connectionreset");
  });
  const notices = async () => {
    await settle();
    return (await emails()).filter(({ text }) => text.includes("ISLAND1"));
  };
  await save.click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  expect(await notices()).toHaveLength(1);
  await save.click();
  await expect(dialog).toBeHidden();
  expect(await notices()).toHaveLength(1);
  await resend();
  await save.click();
  await expect(dialog).toBeHidden();
  expect(await notices()).toHaveLength(2);
});

it("doesn't promise that a buyer gets no email when the page hasn't heard of it yet", async () => {
  const { small } = await addJumper("Harbour scarf", 1);
  await order([small]);
  const { page, id } = await openOrder("Harbour scarf");
  await staff.call("orders.send", { id, tracking: "SCARF1" });
  await page.reload();
  await expect(page.getByText("Dispatch email pending.")).toBeVisible();
  let hasTakenBack = false;
  await page.route("**/staff/call", (route) => {
    const asked = route.request().postData() ?? "";
    if (asked.includes('"orders.step_back"')) hasTakenBack = true;
    return hasTakenBack || !asked.includes('"orders.get"') ? route.continue() : route.abort();
  });
  await settle();
  expect((await emails()).filter(({ text }) => text.includes("SCARF1"))).toHaveLength(1);
  await expect(page.getByText("Dispatch email pending.")).toBeVisible();
  await page.getByRole("button", { name: "What to do with parcel 1" }).click();
  await page.getByRole("menuitem", { name: "It wasn't sent after all" }).click();
  const message = messagesOn(page)
    .getByText(/waits again/u)
    .first();
  await expect(message).toContainText("If the buyer already has the dispatch email, tell them");
});
