// Every mistake here must fail to compile. The numbers go on from the ones in `packages/pakshi`,
// which has all the mistakes that need no extension.
import { defineExtension, definePaymentProvider } from "@pakshi/module";
import { defineSite, field, records } from "pakshi";

import { seats as seatPackage } from "./seats-package/index";
import { site as seats } from "./seats-site/src/site";

const basics = {
  name: "x",
  timeZone: "Europe/London",
  languages: ["en"],
  email: { from: "x@example.com" },
} as const;

// 23. A wrong argument of an outside feature
// @ts-expect-error
await seats.extensions.seats.buy({ event: "show", row: "12" });
// 59. An extension without the features that it needs
defineSite({
  ...basics,
  data: {},
  accounts: { join: "anyone" },
  // @ts-expect-error
  extensions: { seats: seatPackage({ rows: 1, perRow: 1 }) },
});
// 83. An extension with owned records that doesn't ask for accounts
defineExtension({
  id: "x",
  data: {
    // @ts-expect-error
    notes: records({ owned: true, whenAccountDeleted: "delete", fields: { text: field.text() } }),
  },
  // @ts-expect-error
  setup: (_own, _options: {}) => ({}),
});
const ping = defineExtension({
  id: "ping",
  data: {},
  setup: (_own, _options: {}) => ({ now: () => 1 }),
});
const pinged = defineSite({ ...basics, data: {}, extensions: { ping: ping({}) } });
// 84. An event that an extension doesn't have
// @ts-expect-error
pinged.on("ping.anything", { name: "x", run: () => {} });
// 98. An extension that adds accounts
defineExtension({
  id: "x",
  needs: ["accounts"],
  data: {},
  // @ts-expect-error
  setup: (own, _options: {}) => ({ invite: (email: string) => own.system.accounts.add({ email }) }),
});
// 128. An extension that sends emails without asking for it
defineExtension({
  id: "x",
  data: {},
  setup: (own, _options: {}) => ({
    // @ts-expect-error
    hello: () => own.system.email.send({ to: { staff: "people.read" }, subject: "x", text: "x" }),
  }),
});
const kitepay = definePaymentProvider({
  id: "kitepay",
  title: "Kitepay",
  currencies: ["MUR"],
  secrets: { KITEPAY_KEY: "Under Keys." },
  account: "KITEPAY_KEY",
  check: async () => {},
  open: async ({ id }) => ({ url: `https://pay.kitepay.example/${id}` }),
  look: async () => ({ state: "open" }),
});
defineSite({ ...basics, data: {}, payments: { currencies: { MUR: kitepay, GBP: "stripe" } } });
// 170. A currency that the provider doesn't collect
// @ts-expect-error
defineSite({ ...basics, data: {}, payments: { currencies: { GBP: kitepay } } });
// 171. An answer without the amount that the company has
definePaymentProvider({
  id: "kitepay",
  title: "Kitepay",
  currencies: ["MUR"],
  secrets: { KITEPAY_KEY: "Under Keys." },
  // @ts-expect-error
  account: "KITEPAY_MERCHANT",
  check: async () => {},
  open: async () => ({ url: "https://pay.kitepay.example" }),
  // @ts-expect-error
  look: async () => ({ state: "paid", at: new Date(), reference: "1" }),
});
