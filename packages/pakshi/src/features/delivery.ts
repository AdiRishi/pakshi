import { wireMoney } from "@repo/definition/wire";
import type { Money } from "@repo/module/site";

import type { Scope } from "../scope.ts";
import type { Calls, Method } from "./rate-calls.ts";

export interface Delivery {
  couriers(): Promise<Calls["couriers.all"]["output"]>;
  readonly saveSender: Method<"couriers.save">;
  /** What a courier offers for a sample parcel, to choose the service of a method. Books nothing. */
  readonly services: Method<"couriers.services">;
  /** The buyer charge and original carrier quote are separate from purchased postage. */
  ofOrder(order: string): Promise<Calls["couriers.of_order"]["output"]>;
  methods(options?: Calls["shop.deliveries"]["input"]): Promise<Calls["shop.deliveries"]["output"]>;
  /** Set what the buyer pays. Value bands and free delivery use the discounted goods total. */
  readonly saveMethod: Method<"shop.save_delivery">;
  /** What a buyer at an address is offered, what the courier asks for it, and why other methods aren't there. */
  readonly tryAddress: Method<"shop.try_delivery">;
  deleteMethod(id: string): Promise<Calls["shop.delete_delivery"]["output"]>;
  countTagged(tags: readonly string[]): Promise<Calls["shop.count_tagged"]["output"]>;
  zones(): Promise<Calls["shop.zones"]["output"]>;
  /** Use a single country with regions or postcode prefixes and ranges. */
  readonly saveZone: Method<"shop.save_zone">;
  deleteZone(id: string): Promise<Calls["shop.delete_zone"]["output"]>;
}

const amount = ({ minorUnits, currency }: Money) => wireMoney(minorUnits, currency);

function tariff(price: Calls["shop.save_delivery"]["input"]["price"]) {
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

export const deliveryClient = ({ ask }: Scope): Delivery => ({
  couriers: () => ask("couriers.all", {}),
  saveSender: (settings) => ask("couriers.save", settings),
  services: (parcel) => ask("couriers.services", parcel),
  ofOrder: (order) => ask("couriers.of_order", { order }),
  methods: (options = {}) => ask("shop.deliveries", options),
  saveMethod: ({ price, freeFrom, ...method }) =>
    ask("shop.save_delivery", {
      ...method,
      price: tariff(price),
      freeFrom: freeFrom && amount(freeFrom),
    }),
  tryAddress: ({ worth, ...parcel }) =>
    ask("shop.try_delivery", { ...parcel, worth: amount(worth) }),
  deleteMethod: (id) => ask("shop.delete_delivery", { id }),
  countTagged: (tags) => ask("shop.count_tagged", { tags }),
  zones: () => ask("shop.zones", {}),
  saveZone: (zone) => ask("shop.save_zone", zone),
  deleteZone: (id) => ask("shop.delete_zone", { id }),
});
