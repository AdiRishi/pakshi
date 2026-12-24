import { QuoteSource, type Quote, type QuoteKey } from "@pakshi/payment-service";
import { Database, defineModule } from "@pakshi/runtime";
import { and, eq, sql } from "drizzle-orm";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";
import { Effect, Layer, Schema } from "effect";

const quotes = sqliteTable("tickets_quotes", {
  id: text("id").primaryKey(),
  buyer: text("buyer").notNull(),
  seat: text("seat").notNull(),
  terms: text("terms", { mode: "json" }).$type<Quote>().notNull(),
  state: text("state", { enum: ["open", "held", "paid", "released", "returned"] }).notNull(),
});

/** Another author's module. It sells each seat once, for collection at the box office. */
export const tickets = defineModule({
  name: "tickets",
  options: Schema.Struct({}),
  provides: [QuoteSource("tickets")],
  migrations: [
    [
      `CREATE TABLE tickets_quotes (id TEXT PRIMARY KEY, buyer TEXT NOT NULL, seat TEXT NOT NULL,
        terms TEXT NOT NULL, state TEXT NOT NULL) STRICT`,
      `CREATE UNIQUE INDEX tickets_taken ON tickets_quotes (seat)
        WHERE state IN ('held', 'paid')`,
    ],
  ],
  layer: () =>
    Layer.effect(
      QuoteSource("tickets"),
      Effect.gen(function* () {
        const { db, run, batch } = yield* Database;
        const mine = ({ buyer, quoteId }: QuoteKey) =>
          and(eq(quotes.id, quoteId), eq(quotes.buyer, buyer));
        const find = Effect.fnUntraced(function* (key: QuoteKey) {
          const [quote] = yield* run(db.select().from(quotes).where(mine(key)));
          return quote ?? null;
        });
        return {
          review: Effect.fnUntraced(function* (key) {
            const quote = yield* find(key);
            if (!quote) return null;
            const { terms, state } = quote;
            const goods = state === "held" || state === "paid" ? state : "released";
            return {
              terms,
              customerId: terms.recipientId,
              state: state === "open" ? null : goods,
              giftReturned: 0,
            };
          }),
          accept: Effect.fnUntraced(function* (claim, open) {
            const held = sql`EXISTS (SELECT 1 FROM tickets_quotes
              WHERE id = ${claim.quoteId} AND buyer = ${claim.buyer} AND state = 'held')`;
            yield* batch([
              // The index allows one hold for each seat, so this changes nothing if it is taken.
              db.run(sql`UPDATE OR IGNORE ${quotes} SET state = 'held'
                WHERE ${mine(claim)} AND state = 'open'`),
              ...open(held),
            ]);
            const quote = yield* find(claim);
            if (!quote) return { status: "missing" };
            if (quote.state === "open") return { status: "unavailable" };
            return { status: quote.state === "held" ? "accepted" : "expired" };
          }),
          settle: Effect.fnUntraced(function* (payment, { reclaim }) {
            const from = reclaim ? sql`state IN ('held', 'released')` : sql`state = 'held'`;
            yield* run(
              db.run(sql`UPDATE OR IGNORE ${quotes} SET state = 'paid'
                WHERE ${mine(payment)} AND ${from}`),
            );
            const quote = yield* find(payment);
            return quote?.state === "paid" ? quote.terms : null;
          }),
          release: (key, closed) =>
            Effect.succeed([
              db
                .update(quotes)
                .set({ state: "released" })
                .where(and(mine(key), eq(quotes.state, "held"), closed)),
            ]),
          forget: (key, deleted) => [
            db.delete(quotes).where(and(mine(key), eq(quotes.state, "released"), deleted)),
          ],
          // These quotes never use a gift card.
          refundGift: () => Effect.void,
          restock: ({ quoteId }) =>
            run(
              db
                .update(quotes)
                .set({ state: "returned" })
                .where(and(eq(quotes.id, quoteId), eq(quotes.state, "paid"))),
            ),
        };
      }),
    ),
  make: () => Effect.succeed({}),
});

/** Prices a seat at £12 for a signed-in buyer, tax included. */
export const priceSeat = Effect.fnUntraced(function* (
  { db, run }: Database["Service"],
  { userId, customerId }: { readonly userId: string; readonly customerId: string },
  seat: string,
  name = userId,
) {
  const id = crypto.randomUUID();
  const buyer = "user:" + userId;
  const terms: Quote = {
    id,
    currency: "GBP",
    recipientId: customerId,
    contact: { name, email: userId + "@walks.example" },
    lines: [
      {
        variantId: seat,
        quantity: 1,
        title: "Seat " + seat,
        fulfilment: { kind: "physical" },
        taxClass: "standard",
        rateBps: 2000,
        unitPrice: 1200,
        discount: 0,
        discountLabel: null,
        promotion: 0,
        tax: 200,
        total: 1200,
      },
    ],
    delivery: { kind: "collection", label: "Box office" },
    taxMode: "inclusive",
    subtotal: 1200,
    discount: 0,
    shipping: 0,
    shippingTax: 0,
    tax: 200,
    giftCard: 0,
    amount: 1200,
  };
  yield* run(db.insert(quotes).values({ id, buyer, seat, terms, state: "open" }));
  return { buyer, source: "tickets", quoteId: id };
});
