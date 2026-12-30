import type { BusinessBuyer } from "@repo/invoices/contract";
import { assert } from "vitest";

import { browserOf } from "./buyer.ts";
import type { Shop } from "./site.ts";

export const employer = {
  kind: "business",
  name: "Lagoon Textiles Ltd",
  place: {
    line1: "8 Royal Road",
    line2: "Suite 4",
    city: "Port Louis",
    region: "",
    postcode: "11328",
    country: "MU",
  },
  taxNumber: { name: "VAT", number: "20456789" },
  otherNumbers: [{ name: "BRN", number: "C07012345" }],
} as const;

export const employee = { name: "Asha Verma", email: "asha@home.example" };
export const destination = {
  line1: "1 Mill Street",
  line2: "",
  city: "Leeds",
  region: "",
  postcode: "LS1 1AA",
  country: "GB",
};

export async function businessCheckout(
  shop: Shop,
  variant: string,
  delivery: "post" | "collect",
  buyer = browserOf(shop, "guest"),
) {
  await buyer.add(variant);
  const checkout = new URL(await buyer.checkout()).pathname.split("/").at(-1) ?? "";
  const request = { checkout, language: null };
  const who = { visitor: buyer.visitor };
  const typed = {
    ...employee,
    delivery,
    country: "GB",
    ...(delivery === "post" && { ...destination, recipient: "Sam Green" }),
  };
  const open = (billingCountry: string, { visitor } = buyer) =>
    shop.call(
      "shop.open_checkout",
      { ...request, chosen: typed, billingCountry, from: null },
      { visitor },
    );
  const page = await open("MU");
  if (!page || !("deliveries" in page)) throw new Error("No checkout");
  const offer = page.deliveries.find((way) => way.id === delivery);
  assert.isDefined(offer);
  const place = (billing: typeof BusinessBuyer.Type | null, payBy: "online" | "cash" = "online") =>
    shop.call(
      "shop.place_order",
      {
        ...request,
        typed: { ...typed, billing, payBy },
        seen: payBy === "cash" ? (offer.cash?.seen ?? "") : offer.seen,
      },
      who,
    );
  const payAt = async (url: string) => {
    const bank = buyer.bankOn(await buyer.get(url));
    assert.isNotNull(bank);
    await shop.pay(bank);
    return buyer.orderAt(await buyer.comeBack(url.replace(/\/go$/u, "")));
  };
  return { buyer, open, place, payAt, pay: async () => payAt((await place(employer)).url) };
}
