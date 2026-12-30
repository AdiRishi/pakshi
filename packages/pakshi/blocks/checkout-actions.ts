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
  input: { ...address, billingCountry: typed(), previousSeen: typed() },
  run: ({ input }) => {
    if (!input.country) return site.shop.checkout.open();
    // An empty input clears the corresponding part of a saved delivery address.
    return site.shop.checkout.open({
      country: input.country,
      ...(input.billingCountry && { billingCountry: input.billingCountry }),
      ...(input.previousSeen && { previousSeen: input.previousSeen }),
      line1: input.line1 ?? "",
      line2: input.line2 ?? "",
      city: input.city ?? "",
      region: input.region ?? "",
      postcode: input.postcode ?? "",
    });
  },
});

/** Write this in the language of your site. */
const legalName = "Give the legal name of the company.";

/** Pakshi checks all of it by the rules of the country, and says for each input what is wrong. */
export const placeOrder = action({
  input: {
    seen: field.text(),
    acceptedChanges: field.boolean(),
    email: typed(),
    name: typed(),
    phone: typed(),
    ...address,
    recipient: typed(),
    forCompany: field.boolean(),
    billing: field.address({ optional: true }),
    taxNumberName: typed(),
    taxNumber: typed(),
    otherNumberName: typed(),
    otherNumber: typed(),
    delivery: typed(),
    payBy: field.select({ options: ["online", "cash"], optional: true }),
  },
  refusals: { no_company: legalName },
  run: ({ input, refuse }) => {
    const {
      forCompany,
      billing,
      taxNumberName,
      taxNumber,
      otherNumberName,
      otherNumber,
      ...order
    } = input;
    // Missing billing keeps the company saved earlier. Null removes it.
    if (!forCompany) return site.shop.checkout.place({ ...order, billing: null });
    if (!billing?.name) return refuse("no_company", { "billing.name": legalName });
    const { name, line1, line2, city, region, postcode, country } = billing;
    return site.shop.checkout.place({
      ...order,
      billing: {
        name,
        address: { line1, line2, city, region, postcode, country },
        ...(taxNumberName &&
          taxNumber && { taxNumber: { name: taxNumberName, number: taxNumber } }),
        ...(otherNumberName &&
          otherNumber && { otherNumbers: [{ name: otherNumberName, number: otherNumber }] }),
      },
    });
  },
});
