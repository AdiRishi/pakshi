import { defineSite, field, records } from "pakshi";

/** Stands where a site has its own. The blocks import it as `../site`. */
export const site = defineSite({
  name: "A choir",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  email: { from: "hello@choir.example" },
  accounts: { join: "anyone", signInWith: ["email", "google"] },
  payments: { currencies: { GBP: "stripe" } },
  shop: { deliverTo: ["GB"] },
  data: { rooms: records({ fields: { name: field.text() } }) },
});
