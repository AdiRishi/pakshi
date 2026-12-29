import { expect } from "@playwright/test";
import { it } from "vitest";

import { confirmHandover, openOrder, openPacker } from "../integration/node/studio/packing";
import {
  addJumper,
  messagesOn,
  openCheckout,
  openPage,
  openStudio,
  staff,
} from "../integration/node/studio/school";

it("sells with cash on delivery, from the switch in Settings to what the courier asks for", async () => {
  const { small } = await addJumper("Cash scarf", 4);
  const page = await openStudio();
  await openPage(page, "Settings");
  await page
    .getByRole("main")
    .getByRole("link", { name: /^Payment methods/u })
    .click();
  await page.getByRole("link", { name: "Set up: Cash on delivery" }).click();
  await page.getByRole("switch", { name: "Offer cash on delivery" }).click();
  await page.getByLabel("Fee").fill("2");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(messagesOn(page).getByText("Saved")).toBeVisible();

  const buyer = await openCheckout([small]);
  await buyer.getByLabel("Email address").fill("cara@home.example");
  await buyer.getByLabel("Name", { exact: true }).fill("Cara Rao");
  await buyer.getByLabel("Street and number").fill("1 Mill Street");
  await buyer.getByLabel("Town").fill("Leeds");
  await buyer.getByLabel("Postcode").fill("LS1 1AA");
  await expect(buyer.getByRole("button", { name: "Pay £21.95" })).toBeVisible();
  await buyer.getByRole("radio", { name: /Cash on delivery/u }).check();
  await buyer.getByRole("button", { name: "Order for £23.95" }).click();
  await expect(buyer.getByRole("heading", { level: 1 })).toHaveText("Thank you, Cara Rao");
  await expect(buyer.getByText("To pay at the door: £23.95")).toBeVisible();

  const { page: packing, id, name } = await openOrder("Cash scarf");
  await expect(packing.getByText("The courier asks for £23.95 at the door.")).toBeVisible();
  const packer = await openPacker("packing@millstreet.example");
  await packer.getByRole("row").filter({ hasText: "Cash scarf" }).getByRole("link").click();
  await packer.evaluate(() => {
    window.print = () => {
      document.body.dataset["slip"] = document.querySelector(".ui-printout")?.textContent ?? "";
    };
  });
  await packer.getByRole("button", { name: "Print slip", exact: true }).click();
  const slip = packer.locator("body");
  await expect(slip).toHaveAttribute("data-slip", /Cash on delivery.*confirm the amount/iu);
  await expect(slip).not.toHaveAttribute("data-slip", /£|23\.95/u);
  await packing.getByRole("textbox", { name: "Tracking number" }).fill("CASH1");
  await packing.getByRole("button", { name: "Confirm handover", exact: true }).click();
  await confirmHandover(packing);
  await expect(packing.getByText(`${name} is sent`)).toBeVisible();
  await staff.call("orders.report", { id, parcel: null, state: "delivered" });
  expect(await staff.call("orders.get", { order: id })).toMatchObject({
    status: "delivered",
    due: { $money: [0, "GBP"] },
  });
});
