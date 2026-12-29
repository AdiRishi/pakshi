import { action, field, query } from "pakshi";

import { site } from "../site";

const typed = () => field.text({ optional: true, maxLength: 200 });

const address = {
  country: typed(),
  line1: typed(),
  line2: typed(),
  city: typed(),
  region: typed(),
  postcode: typed(),
};

export const openCheckout = query({
  input: { ...address, previousSeen: typed() },
  run: ({ input }) => {
    if (!input.country) return site.shop.checkout.open();
    // An empty input clears the corresponding part of a saved delivery address.
    return site.shop.checkout.open({
      country: input.country,
      ...(input.previousSeen && { previousSeen: input.previousSeen }),
      line1: input.line1 ?? "",
      line2: input.line2 ?? "",
      city: input.city ?? "",
      region: input.region ?? "",
      postcode: input.postcode ?? "",
    });
  },
});

/** Pakshi checks all of it by the rules of the country, and says for each input what is wrong. */
export const placeOrder = action({
  input: {
    seen: field.text(),
    acceptedChanges: field.boolean(),
    email: typed(),
    name: typed(),
    phone: typed(),
    ...address,
    delivery: typed(),
    payBy: field.select({ options: ["online", "cash"], optional: true }),
  },
  run: ({ input }) => site.shop.checkout.place(input),
});
