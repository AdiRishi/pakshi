import { staffTexts } from "@repo/definition/texts";

import { codes } from "./codes.ts";
import { couriers } from "./couriers.ts";
import { deliveries } from "./deliveries.ts";
import { orders } from "./orders.ts";
import { products } from "./products.ts";
import { sales } from "./sales.ts";
import { stock } from "./stock.ts";
import { taxes } from "./taxes.ts";

export const forStaff = staffTexts("shop.staff", {
  en: {
    ...codes.en,
    ...couriers.en,
    ...deliveries.en,
    ...orders.en,
    ...products.en,
    ...sales.en,
    ...stock.en,
    ...taxes.en,
  },
  fr: {
    ...codes.fr,
    ...couriers.fr,
    ...deliveries.fr,
    ...orders.fr,
    ...products.fr,
    ...sales.fr,
    ...stock.fr,
    ...taxes.fr,
  },
});
