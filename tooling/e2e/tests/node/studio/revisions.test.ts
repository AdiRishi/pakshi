import { expect } from "@playwright/test";
import { it } from "vitest";

import { addJumper, openStudio, order, staff } from "./school";

it("requires fresh buyer approval for a changed coat price and keeps the shipped shirts", async () => {
  const shirts = await addJumper("Oxford shirt", 3);
  const coat = await addJumper("Field coat", 3);
  await order([shirts.small, shirts.medium, coat.medium]);
  const {
    items: [placed],
  } = await staff.call("orders.list", { show: "to_send", search: null, cursor: null, limit: 1 });
  if (!placed) throw new Error("No order to send");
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
