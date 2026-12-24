import { libraryPass } from "@pakshi/payments";

/** The shop sells the recording and the maps. The pass has no stock, so its price lives here. */
export const offers = {
  "library-monthly": {
    title: "Audio walk library, one month",
    amount: 1200,
    currency: "GBP",
    taxClass: "standard",
    fulfilment: libraryPass("library", 1, ["harbour-loop", "salt-marsh"]),
  },
} as const;

/** 20% VAT, already in the price. */
export const tax = { mode: "inclusive", rates: { standard: 2000 } } as const;
