import { collectAt, libraryPass, personalAccess } from "@pakshi/payments";

export const offers = {
  "harbour-audio": {
    title: "Harbour Loop audio walk",
    amount: 800,
    currency: "GBP",
    fulfilment: personalAccess("harbour-loop"),
  },
  "library-monthly": {
    title: "Audio walk library, one month",
    amount: 1200,
    currency: "GBP",
    fulfilment: libraryPass("library", 1, ["harbour-loop", "salt-marsh"]),
  },
  "printed-map": {
    title: "Printed Harbour Loop map",
    amount: 400,
    currency: "GBP",
    fulfilment: collectAt("Ferry steps"),
  },
} as const;

export type OfferId = keyof typeof offers;
