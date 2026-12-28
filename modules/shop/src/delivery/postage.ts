import type { Place } from "@repo/addresses";
import { type CourierParcel, wireMoney } from "@repo/definition/wire";
import { hash } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { Carrier, Postage } from "../contract/couriers.ts";
import type { Location } from "../contract/stock.ts";
import { parcelRates } from "../couriers/offers.ts";
import type { findSender } from "../couriers/rows.ts";

interface Sample {
  readonly box: string;
  readonly location: Location | null;
  readonly to: Place;
  /** Without the box. */
  readonly grams: number;
}

export interface RateRequest {
  readonly request: string;
  readonly courier: string;
  readonly service: string;
  readonly currency: string;
  readonly parcel: CourierParcel;
}

/** The parcel that a courier gives a price for. `null` until the shop has a sender and this box. */
export function parcelFor(
  { sender, boxes }: Effect.Success<typeof findSender>,
  { box: id, location, to, grams }: Sample,
): CourierParcel | null {
  const box = boxes.find((one) => one.id === id);
  if (!sender || !box || !grams) return null;
  return {
    from: location?.address ? { ...location.address, email: sender.email } : sender,
    to: { ...to, name: "", email: "", phone: "" },
    grams: grams + box.grams,
    box: { length: box.length, width: box.width, height: box.height },
  };
}

export const requestFor = Effect.fnUntraced(function* (
  { courier, service, box }: typeof Carrier.Type,
  shipping: Effect.Success<typeof findSender>,
  location: Location | null,
  to: Place,
  grams: number,
  currency: string,
) {
  const parcel = parcelFor(shipping, { box, location, to, grams });
  if (!parcel) return null;
  const request = yield* hash(courier, service, currency, JSON.stringify(parcel));
  return { request, courier, service, currency, parcel } satisfies RateRequest;
});

export const quotePostage = Effect.fn("shop.quotePostage")(function* ({
  request,
  courier,
  service,
  currency,
  parcel,
}: RateRequest) {
  const rates = yield* parcelRates(courier, parcel).pipe(
    Effect.catchTag("Refusal", () => Effect.succeed([])),
  );
  const offer = rates.find((one) => one.service === service && one.price.currency === currency);
  if (!offer) return null;
  return {
    request,
    courier,
    service,
    offer: offer.id,
    grams: parcel.grams,
    box: parcel.box,
    price: wireMoney(offer.price.minorUnits, currency),
    days: offer.days,
    at: yield* Clock.currentTimeMillis,
  } satisfies Postage;
});
