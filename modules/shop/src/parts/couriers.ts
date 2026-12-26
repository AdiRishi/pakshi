import { defineModule } from "@repo/module/runtime";

import { couriers as contract } from "../contract/couriers.ts";
import { bookParcel } from "../couriers/book.ts";
import { cancelBooking, openLabel } from "../couriers/label.ts";
import { showOffers } from "../couriers/offers.ts";
import { bookingThing, saveSender, showBookings, showCouriers } from "../couriers/show.ts";

const { operations } = defineModule(contract, {
  migrations: [],
  handlers: {
    all: showCouriers,
    save_sender: saveSender,
    of_order: showBookings,
    offers: showOffers,
    book: bookParcel,
    label: openLabel,
    cancel: cancelBooking,
  },
});

/** Books parcels with the couriers that the site brings. */
export const couriers = { operations, things: { booking: bookingThing } };
