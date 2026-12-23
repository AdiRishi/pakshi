import { auth } from "@pakshi/auth";
import { content } from "@pakshi/content";
import { forms } from "@pakshi/forms";
import { media } from "@pakshi/media";
import { data, defineSite } from "pakshi";

import { leaders } from "./src/collections/leaders.ts";
import { walks } from "./src/collections/walks.ts";
import { groupEnquiry } from "./src/forms/group-enquiry.ts";
import { defaultLocale, locales } from "./src/locale.ts";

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
      },
    }),
    content: content({ locales, defaultLocale, collections: { walks, leaders } }),
    forms: forms({
      definitions: { "group-enquiry": groupEnquiry },
      notify: "duty",
    }),
    media: media(),
  },
});
