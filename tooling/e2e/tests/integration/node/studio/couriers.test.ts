import { expect } from "@playwright/test";
import { it } from "vitest";

import { addJumper, openPage, openStudio, order, staff } from "./school";

async function setUpPost() {
  await staff.call("couriers.save", {
    sender: {
      name: "Mill Street School",
      email: "office@millstreet.example",
      phone: "01539 555123",
      line1: "12 Mill Street",
      line2: "",
      city: "Kendal",
      region: "",
      postcode: "LA9 4AB",
      country: "GB",
    },
    boxes: [{ id: "small", name: "Small", length: 30, width: 20, height: 10, grams: 50 }],
  });
}

it("keeps a printed label waiting until staff confirm handover", async () => {
  const { small, medium } = await addJumper("Winter jumper", 5);
  await setUpPost();
  await order([small]);
  await order([medium]);
  const {
    items: [first, next],
  } = await staff.call("orders.list", { show: "to_send", search: null, cursor: null });
  if (!first || !next) throw new Error("Two orders should be ready to send.");
  const page = await openStudio();
  await page.addInitScript(() => {
    // Chromium's headless shell has no PDF viewer. Load the same bytes as text in the frame.
    Object.defineProperty(navigator, "pdfViewerEnabled", { value: true });
    const create = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (file) =>
      file instanceof Blob && file.type === "application/pdf"
        ? create(new Blob([file], { type: "text/plain" }))
        : create(file);
    document.addEventListener(
      "load",
      ({ target }) => {
        if (target instanceof HTMLIFrameElement && target.contentWindow) {
          target.contentWindow.print = () => {
            document.body.dataset["printed"] = target.contentDocument?.body.textContent ?? "";
          };
        }
      },
      true,
    );
  });
  await page.goto(new URL(`/studio/orders/${first.number}`, page.url()).href);
  const weight = page.getByRole("textbox", { name: /Weight/u });
  await expect(weight).toBeFocused();
  await page.keyboard.type("650");
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("button", { name: "Book for £4.20 and print the label" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("body")).toHaveAttribute("data-printed", /^%PDF-/u);
  expect(await staff.call("orders.get", { order: first.id })).toMatchObject({
    status: "to_send",
    label: "booked",
    parcels: [],
  });
  await page.locator("iframe[data-label]").evaluate((frame) => {
    if (frame instanceof HTMLIFrameElement)
      frame.contentWindow?.dispatchEvent(new Event("afterprint"));
  });
  await expect(page.getByRole("button", { name: "Print label", exact: true })).toBeVisible();
  expect(await staff.call("orders.get", { order: first.id })).toMatchObject({
    status: "to_send",
    label: "booked",
    parcels: [],
  });
  await page.getByRole("button", { name: "Confirm handover" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Mark parcel 1 as sent" })
    .click();
  await expect(page.getByText(`Order ${first.number} is sent`)).toBeVisible();
  await expect(page.getByRole("button", { name: "Print label again" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: `Order ${next.number}` })).toBeVisible();
  await expect(weight).toBeFocused();
  expect(await staff.call("orders.get", { order: first.id })).toMatchObject({
    status: "sent",
    parcels: [{ tracking: expect.stringMatching(/^PRETEND/u) }],
  });
});

async function bookSmall(title: string) {
  const { small, medium } = await addJumper(title, 5);
  await setUpPost();
  await order([small, medium]);
  const { items } = await staff.call("orders.list", {
    show: "to_send",
    search: null,
    cursor: null,
  });
  const first = items.find(({ things }) => things.some((thing) => thing.title === title));
  if (!first) throw new Error("The order isn't in the queue.");
  const { lines } = await staff.call("orders.get", { order: first.id });
  const line = lines.find(({ variant }) => variant === small);
  if (!line) throw new Error("There is no small size.");
  const id = crypto.randomUUID();
  const [offer] = await staff.call("couriers.offers", {
    order: first.id,
    id,
    courier: "shippo",
    grams: 450,
    box: { length: 30, width: 20, height: 10 },
  });
  if (!offer) throw new Error("There is no postage for this parcel.");
  const booking = await staff.call("couriers.book", {
    id,
    offer: offer.id,
    items: [{ line: line.id, quantity: 1 }],
  });
  return { first, booking };
}

it("uses the booked subset in a batch and leaves the manual scan for the other order", async () => {
  const { first, booking } = await bookSmall("Checked shirt");
  await staff.call("orders.slips", { orders: [first.id] });
  const { small } = await addJumper("Cotton cap", 2);
  await order([small]);
  const page = await openStudio();
  await openPage(page, "Orders");
  for (const name of [/Checked shirt/u, /Cotton cap/u])
    await page.getByRole("checkbox", { name }).click();
  await page.getByRole("button", { name: "Send 2" }).click();
  await page.getByRole("textbox", { name: /Tracking number of order/u }).fill("CAP7");
  await page.getByRole("button", { name: "Review 2 selected" }).click();
  await expect(page.getByText(/Still to send.*Checked shirt, M/u)).toBeVisible();
  await page.getByRole("button", { name: "Confirm collection" }).click();
  await expect(page.getByText("All selected parcels recorded.")).toBeVisible();
  expect(await staff.call("orders.get", { order: first.id })).toMatchObject({
    status: "part_sent",
    things: [{ title: "Checked shirt", options: { Size: "M" } }],
    parcels: [{ tracking: booking.tracking, trackingUrl: booking.trackingUrl }],
  });
  const { items } = await staff.call("orders.list", { show: "sent", search: null, cursor: null });
  const cap = items.find(({ things }) => things.some(({ title }) => title === "Cotton cap"));
  if (!cap) throw new Error("The cap should have left in its own parcel.");
  expect(await staff.call("orders.get", { order: cap.id })).toMatchObject({
    parcels: [{ tracking: "CAP7" }],
  });
});

it("shows the booked part and withdraws the print action when a colleague changes the address", async () => {
  const { first } = await bookSmall("Fleece");
  const page = await openStudio();
  await page.clock.install();
  await page.goto(new URL(`/studio/orders/${first.number}`, page.url()).href);
  await expect(page.getByText("1 × Fleece, S", { exact: true })).toBeVisible();
  const print = page.getByRole("button", { name: "Print label", exact: true });
  await expect(print).toBeVisible();
  const { buyer, phone, revision } = await staff.call("orders.get", { order: first.id });
  await staff.call("orders.change_buyer", {
    id: first.id,
    revision,
    ...buyer,
    phone,
    address: {
      line1: "2 Mill Street",
      line2: "",
      city: "Leeds",
      region: "",
      country: "GB",
      postcode: "LS1 1AA",
    },
  });
  await page.clock.fastForward(10_000);
  await expect(page.getByText("The label has the old address", { exact: true })).toBeVisible();
  await expect(print).toHaveCount(0);
});

it("keeps a ready pickup at the shop until staff confirm collection", async () => {
  const { small } = await addJumper("Canvas bag", 3);
  const post = (await staff.call("shop.deliveries", {})).find(({ id }) => id === "post");
  if (!post) throw new Error("The shop needs a delivery method.");
  const pickup = await staff.call("shop.save_delivery", {
    ...post,
    collects: true,
    name: { "en-GB": "Collect in Leeds" },
    help: { "en-GB": "Use the side door on Mill Street." },
    goesTo: [],
    price: { by: "order", price: { $money: [0, "GBP"] } },
  });
  await order([small]);
  await staff.call("shop.save_delivery", { ...post, revision: pickup.revision });
  const { items } = await staff.call("orders.list", {
    show: "to_collect",
    search: null,
    cursor: null,
  });
  const bag = items.find(({ things }) => things.some(({ title }) => title === "Canvas bag"));
  if (!bag) throw new Error("The bag should be waiting for pickup.");
  const page = await openStudio({ width: 390, height: 844 });
  const path = new URL(`/studio/orders/${bag.number}`, page.url()).href;
  await page.goto(path);
  await expect(page.getByText("Use the side door on Mill Street.")).toBeVisible();
  await page.getByRole("button", { name: "Ready to collect" }).click();
  await expect(page.getByText(`Order ${bag.number} is ready to collect`)).toBeVisible();
  expect(await staff.call("orders.get", { order: bag.id })).toMatchObject({
    status: "ready",
    parcels: [{ sentAt: null }],
  });
  await page.goto(path);
  await page.getByRole("button", { name: "Collected", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Collected" }).click();
  await expect(page.getByRole("group", { name: "Where is it?" })).toContainText("Collected:");
  expect(await staff.call("orders.get", { order: bag.id })).toMatchObject({ status: "collected" });
});
