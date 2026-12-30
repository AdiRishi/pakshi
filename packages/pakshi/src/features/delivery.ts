import { wireMoney } from "@repo/definition/wire";
import type { Money } from "@repo/module/site";

import type { Scope } from "../scope.ts";
import type { Calls, Method } from "./commerce-calls.ts";

export interface Delivery {
  couriers(): Promise<Calls["couriers.all"]["output"]>;
  readonly saveSender: Method<"couriers.save">;
  /** What a courier offers for a sample parcel, to choose the service of a method. Books nothing. */
  readonly services: Method<"couriers.services">;
  /** The buyer charge and original carrier quote are separate from purchased postage. */
  ofOrder(order: string): Promise<Calls["couriers.of_order"]["output"]>;
  /** Quote postage for one order. Use a fresh id for each parcel. */
  readonly offers: Method<"couriers.offers">;
  /** Purchase the selected label. Reuse the offer request id on retry and on handover. */
  readonly book: Method<"couriers.book">;
  /** A printable PDF in Base64. Confirm handover separately with orders.send. */
  readonly label: Method<"couriers.label">;
  /** Ask for the unused label to be refunded. Check the outcome with ofOrder. */
  readonly cancel: Method<"couriers.cancel">;
  /** Confirm destruction of a label while its refund is uncertain. */
  readonly discard: Method<"couriers.discard">;
  methods(options?: Calls["shop.deliveries"]["input"]): Promise<Calls["shop.deliveries"]["output"]>;
  /**
   * Add a method with revision 0, or replace the one that `methods` returned with its `revision`. It is
   * refused with `condition` if somebody changed it since. Value bands and free delivery use the discounted goods total.
   */
  readonly saveMethod: Method<"shop.save_delivery">;
  /**
   * What a buyer at an address is offered and why other methods are unavailable.
   * Pass a provider ID or "pakshi" in calculator to test it once. Omit it for the saved country choice.
   */
  readonly tryAddress: Method<"shop.try_delivery">;
  /** At the revision that `methods` returned. */
  readonly deleteMethod: Method<"shop.delete_delivery">;
  countTagged(tags: readonly string[]): Promise<Calls["shop.count_tagged"]["output"]>;
  zones(): Promise<Calls["shop.zones"]["output"]>;
  /** Revision 0 adds a zone. Use a single country with regions or postcode prefixes and ranges. */
  readonly saveZone: Method<"shop.save_zone">;
  readonly deleteZone: Method<"shop.delete_zone">;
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
  offers: (input) => ask("couriers.offers", input),
  book: (input) => ask("couriers.book", input),
  label: (input) => ask("couriers.label", input),
  cancel: (input) => ask("couriers.cancel", input),
  discard: (input) => ask("couriers.discard", input),
  methods: (options = {}) => ask("shop.deliveries", options),
  saveMethod: ({ price, freeFrom, ...method }) =>
    ask("shop.save_delivery", {
      ...method,
      price: tariff(price),
      freeFrom: freeFrom && amount(freeFrom),
    }),
  tryAddress: ({ worth, ...parcel }) =>
    ask("shop.try_delivery", { ...parcel, worth: amount(worth) }),
  deleteMethod: (seen) => ask("shop.delete_delivery", seen),
  countTagged: (tags) => ask("shop.count_tagged", { tags }),
  zones: () => ask("shop.zones", {}),
  saveZone: (zone) => ask("shop.save_zone", zone),
  deleteZone: (seen) => ask("shop.delete_zone", seen),
});
