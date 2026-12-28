import type { Collections } from "@repo/data";
import type { Email } from "@repo/email";
import type { Files } from "@repo/files";
import { defineModule, type Module } from "@repo/module/runtime";
import type { PaymentsServices } from "@repo/payments";

import { couriers as contract } from "../contract/couriers.ts";
import { bookParcel } from "../couriers/book.ts";
import { cancelBooking, discardLabel, openLabel } from "../couriers/label.ts";
import { showOffers } from "../couriers/offers.ts";
import { showServices } from "../couriers/sample.ts";
import type { Couriers } from "../couriers/service.ts";
import { bookingThing, saveSender, showBookings, showCouriers } from "../couriers/show.ts";

const { operations } = defineModule(contract, {
  migrations: [],
  handlers: {
    all: showCouriers,
    save: saveSender,
    of_order: showBookings,
    services: showServices,
    offers: showOffers,
    book: bookParcel,
    label: openLabel,
    cancel: cancelBooking,
    discard: discardLabel,
  },
});

/** Books parcels with the couriers that the site brings. */
export const couriers: Pick<
  Module<PaymentsServices | Collections | Couriers | Files | Email>,
  "operations" | "things"
> = { operations, things: { booking: bookingThing } };
