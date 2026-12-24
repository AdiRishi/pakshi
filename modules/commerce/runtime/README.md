# Commerce runtime

`makeCommerce({ db, discounts? })` returns Effect operations for one environment's D1 database. `initialize()` creates the tables, indexes, and balance triggers. It is safe to repeat.

The host authenticates staff before exposing `staff` operations. The host also supplies the following values to cart and checkout operations. Keep these values out of site input.

| Value         | Meaning                                                                                                                                      |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `buyer`       | An opaque identifier for the verified guest credential or signed-in buyer. Keep it stable across retries. Cart IDs are scoped to this buyer. |
| `customerId`  | The verified buyer's customer ID for personal discounts. Omit it for a guest.                                                                |
| `recipientId` | The verified customer who will receive access. The buyer can buy for someone else.                                                           |

The [contract](../contract/src/index.ts) exports the operation schemas. Compiling `@repo/commerce-contract` generates plain TypeScript types at `@repo/commerce-contract/site`. The Runtime package also exports these types.

## Staff operations

Use `staff.overview()` to read the catalogue, rules, stock, and gift balances. Money fields contain integer minor units. Times contain milliseconds since the Unix epoch.

A save or stock adjustment takes `revision: null` on creation. For an edit, pass the revision the staff member reviewed. Give each new write a unique `idempotencyKey`. Keep the same key and input across retries. A successful retry returns the original `{ status: "saved", revision }` even after another edit. A stale revision or a reused key with changed input returns `conflict`. Malformed input returns `invalid`.

| Operation                                        | Rule                                                                                                                                                                                                                                            |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `saveProduct`, `saveVariant`                     | Each variant belongs to one product. A physical variant needs stock. An access variant names a resource. `taxClass` picks its rate from the region's tax rule.                                                                                  |
| `savePrice`                                      | Each price belongs to one variant, market, and currency. The shop lists an offer when the product, variant, and price are all active.                                                                                                           |
| `saveTax`                                        | Each market and currency pair needs an explicit country and a rate in basis points for each tax class, such as `{ standard: 2000, zero: 0 }`. The mode is `inclusive` or `exclusive`. `taxShipping` controls whether the delivery fee is taxed. |
| `saveShipping`                                   | Each method specifies collection or shipping, a label, and a fee. The fee drops to zero when the discounted merchandise reaches `freeAbove`.                                                                                                    |
| `saveDiscount`                                   | A cart can use one code for its market and currency. A code gives a fixed amount or a percentage in basis points. An optional time window includes `startsAt` and excludes `endsAt`.                                                            |
| `adjustStock`, `stockChanges`                    | A signed quantity and a reason record a stock correction. Available stock is the count on hand less active holds.                                                                                                                               |
| `issueGiftCard`, `adjustGiftCard`, `giftChanges` | Issue a card with a unique ID, a privately generated random code, a currency, and a balance. Adjustments record a reason and can disable a card. Staff can only remove unheld credit.                                                           |

A gift code is a bearer credential. Use a fresh random value of at least 16 characters, such as `crypto.randomUUID()`. Keep it out of logs. Commerce stores a digest and cannot recover the code. A retry of issuance needs the same code and idempotency key.

## Cart and quote

`site.catalogue({ market, currency })` returns matching offers, the tax rule, and active delivery methods. `site.cart({ buyer, cartId })` returns the buyer's cart or `null`.

`site.saveCart` replaces the cart's lines, market, currency, delivery selection, and promotion code. Use a single line per variant and a positive quantity. An empty list clears the cart. The limit is 100 distinct variants. Omit `giftCardCode` to keep the existing card, pass a code to apply one, or pass `null` to remove it. Reads expose only `hasGiftCard`.

For `site.claimCart({ guest, buyer, cartId, revision })`, the host verifies both the guest credential and the signed-in buyer. Only a nonempty guest cart with the reviewed revision and no active purchase can move. The destination must be empty of carts with that ID. Earlier guest quotes expire when the cart moves. A retry with the same identities and revision returns the original result without changing the cart.

`site.prepare({ buyer, cartId, customerId?, recipientId?, idempotencyKey? })` recalculates the requirements for the current cart. Access needs a recipient. Physical goods need a delivery method. Shipping also needs an address in the configured country.

- `incomplete` lists the missing requirements.
- `blocked` gives a reason. For example, a failed hook or an ineligible code stops the calculation.
- `ready` includes a saved quote. Preparation reserves no stock or credit.

Before acceptance, the same preparation key recovers an unexpired quote for the same cart revision and identities. Omit the key or use a new one to request a fresh calculation.

### Price calculation

The optional `discounts` map registers one pure hook per variant ID. The hook receives the verified buyer's `customerId` or `null`, plus the product, variant, quantity, unit price, market, and currency. It returns `null` or `{ label, percentOff }`, directly or through a promise. Use an integer percentage between 1 and 100. A new calculation can run the hook again.

1. Multiply each unit price by its quantity. Apply the hook to that line.
2. Check the promotion's minimum against the remaining merchandise total. Apply the promotion up to that total.
3. Share the promotion between the lines in proportion to their price. Calculate each line's tax from the rate for its tax class. An inclusive rate extracts the tax already in the price. An exclusive rate adds tax.
4. Calculate the delivery fee. With `taxShipping`, share it between the tax rates of the physical lines, in proportion to their totals, and tax each share once. If those totals are all zero, use the prices before discounts.
5. Apply available gift credit in the same currency. The quote's `amount` is the remaining charge. It can be zero.

Each percentage calculation rounds half up to a minor unit. Commerce rejects totals outside the safe integer range.

## Trusted checkout operations

For the integrated service, use [Checkout](../../payments/runtime/checkout.md). Keep the following operations in the Runtime. Commerce never contacts a payment provider. Use `{ kind: "order", reference: quote.id }` as the checkout fulfilment reference.

1. After buyer confirmation, call `accept({ buyer, quoteId, customerId?, recipientId? })` with the identities used during preparation. A quote lasts 15 minutes or until the gift card expires, whichever comes first. An active price can change without invalidating the agreed amount. A new cart, variant, tax, or delivery revision requires a fresh review.
2. An `accepted` result claims that cart and holds all physical units and gift credit in one D1 batch. A retry by the buyer returns the accepted quote even after the review deadline. `review({ buyer, quoteId })` reads the saved terms, the gift credit returned so far, and whether the purchase is held, paid or released. Use the quote ID as a stable purchase key across checkout retries.
3. Only after payment verification, call `settle({ buyer, quoteId, checkoutId, amount, currency })`. It returns the saved quote for a matching payment, including on retry. A mismatch returns `null`. Settlement converts the holds into a sale. A zero balance needs explicit confirmation by the host before settlement.
4. Use the returned lines and delivery terms for fulfilment. Retry fulfilment against the same checkout ID. Later catalogue edits leave those terms intact.

### Expiry and reversals

Commerce has no deadline of its own. Payments decides when a checkout is closed. `release({ buyer, quoteId }, now)` returns D1 statements. Run them in the same batch, straight after the write that closes the checkout. They free the held units and credit and move the cart to a new revision, so an old tab cannot reclaim it.

Each cart revision sells once. If a verified payment arrives after a release, `settle` takes the goods and credit again when they are still available. It returns `null` when they are not. Pass `{ reclaim: false }` for a purchase that has already been refunded.

`restock({ quoteId, lines, reason, idempotencyKey })` records physical units restored after a `return` or `refund`. The two reasons share the same sold quantity limit. `refundGift({ quoteId, amount, idempotencyKey })` restores at most the captured gift balance. These operations require a settled sale. They record inventory or credit changes independently of external refunds.

## Local checks

Run the following commands at the workspace root.

```sh
pnpm exec turbo run compile --filter=@pakshi/commerce-runtime
pnpm --filter @pakshi/commerce-runtime test
```

The [integration tests](tests/integration) use Miniflare D1 and an Effect test clock.
