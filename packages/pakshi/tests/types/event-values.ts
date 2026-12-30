import {
  content,
  defineSite,
  field,
  money,
  records,
  type Money,
  type TranscriptValue,
} from "pakshi";
import { expectTypeOf } from "vitest";

const price = field.price({ currencies: ["GBP", "INR"] });
const paid = field.money({ currency: ["GBP", "INR"] });
const deposit = field.money({ currency: "GBP" });
const site = defineSite({
  name: "Music school",
  timeZone: "Europe/London",
  languages: ["en"],
  email: { from: "desk@school.example" },
  payments: { currencies: { GBP: "stripe", INR: "stripe" } },
  data: {
    courses: content({
      fields: { price, audio: field.file(), words: field.transcript({ from: "audio" }) },
    }),
    bookings: records({ fields: { paid, deposit } }),
  },
  events: { "course.offered": { terms: field.group({ fields: { price, paid, deposit } }) } },
  shop: { deliverTo: ["GB"], fields: { priceList: price } },
});

site.on("course.offered", {
  name: "Send offer",
  run({ terms }) {
    expectTypeOf(terms.paid).toEqualTypeOf<Money>();
    expectTypeOf(terms.deposit).toEqualTypeOf<Money<"GBP">>();
    expectTypeOf(terms.price.GBP).toEqualTypeOf<Money<"GBP"> | undefined>();
    expectTypeOf(terms.price.EUR).toEqualTypeOf<Money<"EUR"> | undefined>();
  },
});
site.on("content.published", {
  name: "Index",
  run({ language, entry }) {
    expectTypeOf(language).toEqualTypeOf<string>();
    expectTypeOf(entry.language).toEqualTypeOf<string>();
    expectTypeOf(entry.languages).toEqualTypeOf<readonly string[]>();
    expectTypeOf(entry.words).toEqualTypeOf<TranscriptValue | null>();
    expectTypeOf(entry.price).toEqualTypeOf<Money>();
  },
});
site.on("product.unpublished", {
  name: "Remove",
  run({ product, language }) {
    expectTypeOf(language).toEqualTypeOf<string>();
    expectTypeOf(product.priceList).toEqualTypeOf<Money>();
  },
});
site.on("payment.refunded", {
  name: "Reconcile",
  run({ removed }) {
    expectTypeOf(removed.bookings).items.toHaveProperty("paid").toEqualTypeOf<Money>();
    expectTypeOf(removed.bookings).items.toHaveProperty("deposit").toEqualTypeOf<Money<"GBP">>();
  },
});

await site.emit("course.offered", {
  terms: {
    // @ts-expect-error A new offer must quote all current currencies.
    price: { GBP: money(20, "GBP") },
    // @ts-expect-error A new offer cannot use an earlier currency.
    paid: money(12, "EUR"),
    deposit: money(4, "GBP"),
  },
});
