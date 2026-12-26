import { action, field, query } from "pakshi";

import { site } from "../site";

const typed = () => field.text({ optional: true, maxLength: 200 });

/** What the page shows. The browser asks again when the buyer chooses what changes the price. */
export const openCheckout = query({
  input: { country: typed(), region: typed(), postcode: typed() },
  run: ({ input }) => site.shop.checkout.open(input),
});

/** Pakshi checks all of it by the rules of the country, and says for each input what is wrong. */
export const placeOrder = action({
  input: {
    seen: field.text(),
    email: typed(),
    name: typed(),
    phone: typed(),
    country: typed(),
    line1: typed(),
    line2: typed(),
    city: typed(),
    region: typed(),
    postcode: typed(),
    delivery: typed(),
    payBy: field.select({ options: ["online", "cash"], optional: true }),
  },
  run: ({ input }) => site.shop.checkout.place(input),
});
