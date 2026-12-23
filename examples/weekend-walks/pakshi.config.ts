import { access } from "@pakshi/access";
import { auth } from "@pakshi/auth";
import { commerce } from "@pakshi/commerce";
import { content } from "@pakshi/content";
import { forms } from "@pakshi/forms";
import { media } from "@pakshi/media";
import { orders } from "@pakshi/orders";
import { checkout } from "@pakshi/payments";
import { subscriptions } from "@pakshi/subscriptions";
import { data, defineSite } from "pakshi";

import { leaders } from "./src/collections/leaders.ts";
import { walks } from "./src/collections/walks.ts";
import { groupEnquiry } from "./src/forms/group-enquiry.ts";
import { defaultLocale, locales } from "./src/locale.ts";
import { offers } from "./src/offers.ts";

export default defineSite({
  modules: {
    auth: auth(),
    data: data({
      collections: {
        bookings: {
          label: "Bookings",
          fields: { contact: "text", places: "integer", requestedDates: "dates" },
          managed: { confirmedDate: "date" },
        },
        journals: {
          label: "Walk journals",
          fields: { walk: "text", visitedStops: { type: "text", editable: true } },
        },
      },
    }),
    content: content({ locales, defaultLocale, collections: { walks, leaders } }),
    forms: forms({
      definitions: { "group-enquiry": groupEnquiry },
      notify: "duty",
    }),
    media: media(),
    access: access(),
    checkout: checkout({ offers, returnPath: "/checkout" }),
    subscriptions: subscriptions(),
    orders: orders({ path: "/order" }),
    commerce: commerce(),
  },
});
