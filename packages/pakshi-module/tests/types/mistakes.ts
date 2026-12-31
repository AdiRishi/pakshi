// Every mistake here must fail to compile. The numbers go on from the ones in `packages/pakshi`,
// which has all the mistakes that need no extension.
import { defineExtension, definePaymentProvider } from "@pakshi/module";
import { defineSite, field, money, records } from "pakshi";

import { seats as seatPackage } from "./seats-package/index";
import { site as seats } from "./seats-site/src/site";

const basics = {
  name: "x",
  timeZone: "Europe/London",
  languages: ["en"],
  email: { from: "x@example.com" },
} as const;

const seat = {
  event: "show",
  place: 3,
  title: "Matinee",
  amount: money(300, "MUR"),
  returnTo: "/thanks",
} as const;
await seats.extensions.seats.buy({ ...seat, row: 12 });
// @ts-expect-error A row must be a number.
await seats.extensions.seats.buy({ ...seat, row: "12" });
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
  setup: () => ({}),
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
defineExtension({
  id: "x",
  needs: ["accounts"],
  data: {},
  // @ts-expect-error Only the site knows all required account fields.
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
const provider = {
  id: "kitepay",
  title: "Kitepay",
  currencies: ["MUR"],
  secrets: { KITEPAY_KEY: "Under Keys." },
  account: "KITEPAY_KEY",
  check: async () => {},
  open: async () => ({ url: "https://pay.kitepay.example" }),
  look: async () => ({ state: "open" as const }),
} as const;
const kitepay = definePaymentProvider(provider);
defineSite({ ...basics, data: {}, payments: { currencies: { MUR: kitepay, GBP: "stripe" } } });
// 170. A currency that the provider doesn't collect
// @ts-expect-error
defineSite({ ...basics, data: {}, payments: { currencies: { GBP: kitepay } } });
definePaymentProvider({
  ...provider,
  // @ts-expect-error The merchant key must appear in secrets.
  account: "KITEPAY_MERCHANT",
});
definePaymentProvider({
  ...provider,
  // @ts-expect-error A paid answer must state the amount the company received.
  look: async () => ({ state: "paid", at: new Date(), reference: "1" }),
});

// 171. A permission the extension never declared
const reviews = defineExtension({
  id: "reviews",
  permissions: { "tickets.approve": "Approve tickets" },
  data: { tickets: records({ fields: { name: field.text() } }) },
  setup(own) {
    own.action("tickets", "approve", {
      label: "Approve",
      needs: ["tickets.read", "tickets.approve"],
      run({ staff }) {
        staff.can("tickets.approve");
        // @ts-expect-error The extension uses its local names.
        staff.can("reviews/tickets.approve");
      },
    });
    own.tile("waiting", {
      label: "Waiting",
      // @ts-expect-error
      needs: "tickets.approved",
      run: () => ({ value: 0 }),
    });
    return {};
  },
});
const boxOffice = defineSite({
  ...basics,
  data: {},
  extensions: { desk: reviews({}) },
  roles: { usher: { label: "Usher", can: ["reviews/tickets.read", "reviews/tickets.approve"] } },
});
boxOffice.tile("queue", {
  label: "Queue",
  needs: "reviews/tickets.approve",
  run({ staff }) {
    // @ts-expect-error The installation key is not the permanent ID.
    staff.can("desk/tickets.approve");
    return { value: Number(staff.can("reviews/tickets.approve")) };
  },
});

defineExtension({
  id: "reviews",
  data: { tickets: records({ fields: { name: field.text() } }) },
  permissions: {
    // @ts-expect-error A generated permission already grants access to the collection.
    "tickets.read": "See tickets",
    // @ts-expect-error The staff editor belongs to Pakshi.
    "staff.edit": "Manage colleagues",
    // @ts-expect-error Another extension owns this key.
    "other/tickets.approve": "Approve tickets",
  },
  setup: () => ({}),
});

defineExtension({
  id: "desk",
  data: {
    branches: records({ fields: { name: field.text() } }),
    // @ts-expect-error Only the site can declare staffScope.
    requests: records({
      fields: { branchId: field.reference({ to: "branches" }) },
      staffScope: "branchId",
    }),
  },
  setup: () => ({}),
});
