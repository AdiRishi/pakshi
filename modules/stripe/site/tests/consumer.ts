import { stripe } from "@pakshi/stripe";
import { defineSite } from "pakshi";

export default defineSite({
  modules: { stripe: stripe({ currencies: ["GBP"], presentations: ["hosted", "embedded"] }) },
});

// @ts-expect-error A provider needs at least one currency.
export const refused = stripe({ currencies: [] });
