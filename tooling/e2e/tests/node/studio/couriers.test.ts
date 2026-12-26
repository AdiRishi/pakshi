import { expect } from "@playwright/test";
import { it } from "vitest";

import { addJumper, openStudio, order, staff } from "./school";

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

it("takes a weight and two presses of Enter to print, send and start the next parcel", async () => {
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
  await expect(page.getByText(`Order ${first.number} is sent`)).toBeVisible();
  await expect(page.getByRole("button", { name: "Print label again" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: `Order ${next.number}` })).toBeVisible();
  await expect(weight).toBeFocused();
  expect(await staff.call("orders.get", { order: first.id })).toMatchObject({
    status: "sent",
    parcels: [{ tracking: expect.stringMatching(/^PRETEND/u) }],
  });
});

it("shows the booked part and withdraws the print action when a colleague changes the address", async () => {
  const { small, medium } = await addJumper("Fleece", 5);
  await setUpPost();
  await order([small, medium]);
  const { items } = await staff.call("orders.list", {
    show: "to_send",
    search: null,
    cursor: null,
  });
  const first = items.find(({ things }) => things.some(({ title }) => title === "Fleece"));
  if (!first) throw new Error("The fleece order isn't in the queue.");
  const { lines, buyer, phone } = await staff.call("orders.get", { order: first.id });
  const line = lines.find(({ variant }) => variant === small);
  if (!line) throw new Error("There is no small fleece.");
  const id = crypto.randomUUID();
  const [offer] = await staff.call("couriers.offers", {
    order: first.id,
    id,
    courier: "shippo",
    grams: 450,
    box: { length: 30, width: 20, height: 10 },
  });
  if (!offer) throw new Error("There is no postage for this parcel.");
  await staff.call("couriers.book", {
    id,
    offer: offer.id,
    items: [{ line: line.id, quantity: 1 }],
  });
  const page = await openStudio();
  await page.goto(new URL(`/studio/orders/${first.number}`, page.url()).href);
  await expect(page.getByText("1 × Fleece, S", { exact: true })).toBeVisible();
  const print = page.getByRole("button", { name: "Print label", exact: true });
  await expect(print).toBeVisible();
  await staff.call("orders.change_buyer", {
    id: first.id,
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
  await expect(page.getByText("The label has the old address", { exact: true })).toBeVisible({
    timeout: 15000,
  });
  await expect(print).toHaveCount(0);
});
