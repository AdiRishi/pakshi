import { wireMoney } from "@repo/definition/wire";
import type { Input } from "@repo/module/contract";
import type { Money } from "@repo/module/site";

import type { SiteCall } from "../calling/calls.ts";
import type { Decoded } from "../data/decode.ts";
import type { Scope } from "../scope.ts";

type Method = Decoded<Input<SiteCall, "shop.save_delivery">>;
const amount = ({ minorUnits, currency }: Money) => wireMoney(minorUnits, currency);

function tariff(price: Method["price"]) {
  const { by } = price;
  switch (by) {
    case "order":
      return { by, price: amount(price.price) };
    case "weight":
      return {
        by,
        gramsWithout: price.gramsWithout,
        steps: price.steps.map(({ upTo, price }) => ({ upTo, price: amount(price) })),
      };
    case "value":
      return {
        by,
        steps: price.steps.map(({ upTo, price }) => ({
          upTo: upTo && amount(upTo),
          price: amount(price),
        })),
      };
  }
}

export const deliveryClient = ({ ask }: Scope) => ({
  couriers: () => ask("couriers.all", {}),
  saveSender: (settings: Input<SiteCall, "couriers.save">) => ask("couriers.save", settings),
  /** The buyer charge and original carrier quote are separate from purchased postage. */
  ofOrder: (order: string) => ask("couriers.of_order", { order }),
  methods: (options: Input<SiteCall, "shop.deliveries"> = {}) => ask("shop.deliveries", options),
  /** Set what the buyer pays. Value bands and free delivery use the discounted goods total. */
  saveMethod: ({ price, freeFrom, ...method }: Method) =>
    ask("shop.save_delivery", {
      ...method,
      price: tariff(price),
      freeFrom: freeFrom && amount(freeFrom),
    }),
  deleteMethod: (id: string) => ask("shop.delete_delivery", { id }),
  countTagged: (tags: readonly string[]) => ask("shop.count_tagged", { tags }),
  zones: () => ask("shop.zones", {}),
  /** Use a single country with regions or postcode prefixes and ranges. */
  saveZone: (zone: Input<SiteCall, "shop.save_zone">) => ask("shop.save_zone", zone),
  deleteZone: (id: string) => ask("shop.delete_zone", { id }),
});

export type Delivery = ReturnType<typeof deliveryClient>;
