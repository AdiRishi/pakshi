import { expect } from "@playwright/test";
import { it } from "vitest";

import { addJumper, openStudio, order, staff } from "./school";

it("takes a weight and two presses of Enter to print, send and start the next parcel", async () => {
  const { small, medium } = await addJumper("Winter jumper", 5);
  await order([small]);
  await order([medium]);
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
  await expect(page.getByText(`Order ${first.number} is sent`)).toBeVisible();
  await expect(page.locator("body")).toHaveAttribute("data-printed", /^%PDF-/u);
  await expect(page.getByRole("heading", { level: 1, name: `Order ${next.number}` })).toBeVisible();
  await expect(weight).toBeFocused();
  expect(await staff.call("orders.get", { order: first.id })).toMatchObject({
    status: "sent",
    parcels: [{ tracking: expect.stringMatching(/^PRETEND/u) }],
  });
});
