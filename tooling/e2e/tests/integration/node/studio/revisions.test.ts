import { expect } from "@playwright/test";
import { it } from "vitest";

import { addJumper, emails, openBrowser, openStudio, order, settle, staff } from "./school";

async function latestOrder() {
  const {
    items: [placed],
  } = await staff.call("orders.list", { show: "all", search: null, cursor: null, limit: 1 });
  if (!placed) throw new Error("No order to send");
  return placed;
}

it("requires fresh buyer approval for a changed coat price and keeps the shipped shirts", async () => {
  const shirts = await addJumper("Oxford shirt", 3);
  const coat = await addJumper("Field coat", 3);
  await order([shirts.small, shirts.medium, coat.medium]);
  const placed = await latestOrder();
  const get = () => staff.call("orders.get", { order: placed.id });
  const { lines } = await get();
  await staff.call("orders.send", {
    id: placed.id,
    items: lines
      .filter((line) => line.product === shirts.product)
      .map((line) => ({ line: line.id, quantity: 1 })),
    tracking: "SHIRTS",
  });
  const { parcels } = await get();
  const reprice = (from: number, to: number) =>
    staff.call("shop.set_prices", {
      changes: [
        {
          product: coat.product,
          variant: coat.small,
          price: { from: { $money: [from, "GBP"] }, to: { $money: [to, "GBP"] } },
        },
      ],
    });
  await reprice(1800, 2000);
  const page = await openStudio();
  await page.goto(new URL(`/studio/orders/${placed.number}`, page.url()).href);
  await page.getByRole("link", { name: "Edit order" }).press("Enter");
  const choose = async () => {
    await page.getByRole("combobox", { name: "Replacement" }).click();
    await page.getByRole("option", { name: "Field coat, S" }).click();
    await page.getByRole("link", { name: "Review change" }).press("Enter");
  };
  await choose();
  const approve = page.getByRole("checkbox", { name: /buyer approved/u });
  const save = page.getByRole("button", { name: "Save revision" });
  await approve.check();
  await reprice(2000, 2200);
  await save.press("Enter");
  await page.getByRole("link", { name: "Review again" }).click();
  await choose();
  await expect(approve).not.toBeChecked();
  await save.press("Enter");
  await expect(approve).toBeFocused();
  await approve.press("Space");
  await save.press("Enter");
  await expect(page.getByRole("heading", { name: "£4.00 still to pay" })).toBeVisible();
  expect(await get()).toMatchObject({
    parcels,
    things: [{ title: "Field coat", options: { Size: "S" } }],
    funding: { due: { $money: [400, "GBP"] } },
  });
});

it("keeps the approved change in the history and timeline after cancellation", async () => {
  const coat = await addJumper("Raincoat", 1, { price: 6000, postage: 0 });
  await staff.call("shop.set_prices", {
    changes: [
      {
        product: coat.product,
        variant: coat.medium,
        price: { from: { $money: [6000, "GBP"] }, to: { $money: [7800, "GBP"] } },
      },
    ],
  });
  await order([coat.small]);
  const { id, number } = await latestOrder();
  const {
    revision,
    lines: [line],
  } = await staff.call("orders.get", { order: id });
  if (!line) throw new Error("Missing coat");
  const change = { id, revision, line: line.id, variant: coat.medium };
  const { reviewed } = await staff.call("orders.review_revision", change);
  await staff.call("orders.apply_revision", { ...change, reviewed, buyerApproved: true });
  await staff.call("orders.cancel", { id });
  await settle();

  const page = await openStudio();
  await page.goto(new URL(`/studio/orders/${number}`, page.url()).href);
  const history = page.getByRole("group", { name: "Order changes" });
  await expect(history).toContainText("Raincoat, S · £60.00");
  await expect(history).toContainText("Raincoat, M · £78.00");
  await expect(page.getByRole("group", { name: "What happened" })).toContainText("Revision 2");
  await expect(page.getByRole("link", { name: "Edit order" })).toHaveCount(0);
});

it("names the components released and reserved when a gift box changes size", async () => {
  const box = await addJumper("Gift box", 0);
  const component = async (name: string) => {
    const { id } = await staff.call("stock.create_item", { name, once: crypto.randomUUID() });
    await staff.call("stock.count_level", {
      item: id,
      location: "main",
      units: 5,
      revision: 0,
      once: crypto.randomUUID(),
    });
    return id;
  };
  const mug = await component("Mug");
  const tin = await component("Tin");
  const ribbon = await component("Ribbon");
  await staff.call("stock.set_components", {
    variant: box.small,
    revision: 0,
    components: [
      { item: mug, units: 2 },
      { item: tin, units: 1 },
      { item: ribbon, units: 1 },
    ],
  });
  await staff.call("stock.set_components", {
    variant: box.medium,
    revision: 0,
    components: [
      { item: mug, units: 4 },
      { item: tin, units: 1 },
    ],
  });
  await order([box.small]);
  const { number } = await latestOrder();
  const page = await openStudio();
  await page.goto(new URL(`/studio/orders/${number}/edit`, page.url()).href);
  await page.getByRole("combobox", { name: "Replacement" }).click();
  await page.getByRole("option", { name: "Gift box, M" }).click();
  await page.getByRole("link", { name: "Review change" }).click();
  await expect(page.getByText("Reserve Mug × 2", { exact: true })).toBeVisible();
  await expect(page.getByText("Release Ribbon × 1", { exact: true })).toBeVisible();
  await expect(page.getByText(/^(Reserve|Release) Tin/u)).toHaveCount(0);
});

it("lets the buyer approve a larger shirt and the last belt from the emailed order page", async () => {
  const shirt = await addJumper("Oxford shirt", 1, { price: 3000 });
  await addJumper("Leather belt", 1, { price: 1200 });
  await order([shirt.small]);
  const { number } = await latestOrder();
  const page = await openStudio();
  await page.goto(new URL(`/studio/orders/${number}`, page.url()).href);
  await page.getByRole("link", { name: "Edit order" }).click();
  await page.getByRole("button", { name: "Change items and quantities" }).click();
  await page.getByRole("combobox", { name: "Oxford shirt, S" }).click();
  await page.getByRole("option", { name: "Oxford shirt, M" }).click();
  await page.getByRole("combobox", { name: "Add an item" }).fill("belt");
  await page.getByRole("option", { name: /Leather belt, M/u }).click();
  await page.getByRole("button", { name: "Review proposal" }).click();
  await page.getByRole("textbox", { name: /Hold stock/u }).fill("15");
  await page.getByRole("button", { name: "Send proposal" }).click();
  const history = page.getByRole("group", { name: "Order proposals" });
  await expect(history).toContainText("Stock held until");
  await settle();
  const email = (await emails()).find(({ subject }) => subject.includes("Review a change"));
  const link = /http\S+\/pakshi\/order\/\w+/u.exec(email?.text ?? "")?.[0];
  if (!link) throw new Error("The buyer did not get the review link.");
  const buyer = await openBrowser({ width: 390, height: 844 });
  await buyer.goto(link);
  await expect(buyer.getByText("Stock held until", { exact: false })).toBeVisible();
  await expect(buyer.getByText("Leather belt, M")).toBeVisible();
  await buyer.getByRole("button", { name: "Accept change" }).click();
  await expect(buyer.getByRole("link", { name: "Pay £12.00" })).toBeVisible();
  await page.reload();
  await expect(history).toContainText("Accepted");
  await expect(page.getByRole("heading", { name: "£12.00 still to pay" })).toBeVisible();
});
