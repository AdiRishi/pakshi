import { wireMoney } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import { checkPerson } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { couriers } from "../contract/couriers.ts";
import { parcelFor } from "../delivery/postage.ts";
import { locationById } from "../stock/locations.ts";
import { forStaff } from "../texts/staff/index.ts";
import { parcelRates } from "./offers.ts";
import { findSender, refused } from "./rows.ts";

/** What a courier would do with one parcel, for staff who choose a service for a method. */
export const showServices = Effect.fn("couriers.services")(function* ({
  courier,
  location,
  ...sample
}: InputOf<typeof couriers, "services">) {
  yield* checkPerson("payments.read");
  const from = location === null ? null : yield* locationById(location);
  const parcel = parcelFor(yield* findSender, { ...sample, location: from });
  if (!parcel) return yield* refused(forStaff.said("courier.sender"));
  return (yield* parcelRates(courier, parcel)).map(({ service, price, days }) => ({
    service,
    price: wireMoney(price.minorUnits, price.currency),
    days,
  }));
});
