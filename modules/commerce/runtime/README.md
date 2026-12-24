# Commerce

This module keeps the catalogue, stock, gift cards and carts. It prices a cart as a quote and holds the goods while the buyer pays. [Checkout](../../../docs/capabilities/checkout.mdx#sell-a-cart) describes what buyers and staff see.

It needs Payments and Orders. Payments finds it as [`QuoteSource("commerce")`](../../payments/service/README.md). Commerce never contacts a payment provider.

## Who is asking

The Runtime works out who the visitor is. A cart belongs to a signed-in account or to a guest credential, and its ID is only unique for that buyer. If the site has Customers, a signed-in buyer's customer record can earn a personal discount. If it also has Access, that customer receives the recordings.

`claimCart` moves a guest's cart to the account they have just signed in with, so it needs both credentials. The account must have no cart with that ID, and the guest cart must have lines, the reviewed revision and no purchase. Earlier quotes of the guest cart stop working.

## Staff operations

Money is in integer minor units. Times are in milliseconds since the Unix epoch.

Every save has a `revision`: `null` to create something, or the one that the member reviewed. It also has an `idempotencyKey`. Repeating a request with the same key and input returns the first answer, even after another edit. A stale revision, or a used key with other input, returns `conflict`.

| Operation                                        | Rule                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `saveCategory`, `deleteCategory`                 | A flat list. A product can be in several. Deleting one leaves its products in the shop.                                                                                                                                                                                                                                                                                                                                           |
| `arrange`                                        | Puts products, variants or categories in the order of the IDs. Send all of them. It has no revision, so the last one wins, and it never gets in the way of an edit. A new one goes last.                                                                                                                                                                                                                                          |
| `saveProduct`, `saveVariant`                     | Each variant belongs to one product. A physical variant needs stock. An access variant names a resource. `taxClass` picks its rate from the region's tax rule. It must be lowercase. A stock code belongs to one variant, whatever its capitals. A second one answers `duplicate`. `images` holds IDs from the library, with the main one first. An unknown one answers `invalid`, and so does any image on a site without Media. |
| `savePrice`                                      | Each price belongs to one variant, market, and currency. The shop lists an offer when the product, variant, and price are all active.                                                                                                                                                                                                                                                                                             |
| `saveTax`                                        | Each market and currency pair needs an explicit country and a rate in basis points for each tax class, such as `{ standard: 2000, zero: 0 }`. The mode is `inclusive` or `exclusive`. `taxShipping` controls whether the delivery fee is taxed.                                                                                                                                                                                   |
| `saveShipping`                                   | Each method specifies collection or shipping, a label, and a fee. The fee drops to zero when the discounted merchandise reaches `freeAbove`.                                                                                                                                                                                                                                                                                      |
| `saveDiscount`                                   | A cart can use one code for its market and currency. A code gives a fixed amount or a percentage in basis points. An optional time window includes `startsAt` and excludes `endsAt`.                                                                                                                                                                                                                                              |
| `adjustStock`, `stockChanges`                    | A signed quantity and a reason record a stock correction. Available stock is the count on hand less active holds.                                                                                                                                                                                                                                                                                                                 |
| `issueGiftCard`, `adjustGiftCard`, `giftChanges` | Issue a card with a unique ID, a privately generated random code, a currency, and a balance. Adjustments record a reason and can disable a card. Staff can only remove unheld credit.                                                                                                                                                                                                                                             |

Price lists and their exact prices are ordinary pages, `price-lists` and `list-prices`. A list for a group names a resource of Access. Commerce asks `Openings` which groups a customer belongs to, and only if such a list runs.

A gift code is worth money to whoever knows it. Use a fresh random value of at least 16 characters, such as `crypto.randomUUID()`, and keep it out of logs. Commerce saves only a hash. Issuing the card again after a lost reply needs the same code and key.

## Prices

`prepare` works out the price of a cart as it is now.

- `incomplete` lists what is missing. Access needs a recipient. Physical goods need a delivery method, and shipping also needs an address in the region's country.
- `blocked` gives a reason, such as a discount code that has expired or a hook that failed.
- `ready` has a saved quote. It lasts 15 minutes, or until its gift card expires. It holds no stock and no credit.

The same `idempotencyKey` returns the same quote while the cart and the buyer stay the same.

1. Take the lowest of the normal price and of every price list that runs now and that this customer may use. In a list, an exact price replaces the percentage.
2. Multiply each unit price by its quantity. Ask the site's `defineDiscount` hook for that variant, if it has one.
3. Check the promotion's minimum against the remaining merchandise total. Apply the promotion up to that total.
4. Share the promotion between the lines in proportion to their price. Calculate each line's tax from the rate for its tax class. An inclusive rate extracts the tax already in the price. An exclusive rate adds tax.
5. Calculate the delivery fee. With `taxShipping`, share it between the tax rates of the physical lines, in proportion to their totals, and tax each share once. If those totals are all zero, use the prices before discounts.
6. Apply available gift credit in the same currency. The quote's `amount` is the remaining charge. It can be zero.

Each percentage calculation rounds half up to a minor unit. Commerce rejects totals outside the safe integer range.

## Holding and selling goods

Payments decides when a checkout opens, is paid or closes. Its statements and those of Commerce go in one batch.

| Service call | What happens                                                                                                                                                              |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `accept`     | Claims the cart and holds every unit and the gift credit, or nothing. A changed cart, variant, tax rule or delivery method needs a fresh quote. A changed price does not. |
| `settle`     | Turns the hold into a sale for one checkout. With `reclaim`, a payment that arrives after the hold ended takes the goods again if they are still there.                   |
| `release`    | Ends the hold and gives the cart a new revision, so an old tab cannot use it.                                                                                             |
| `refundGift` | Returns gift credit, up to what the sale used.                                                                                                                            |
| `restock`    | Takes back goods, up to what the sale sold. A return and a refund share that limit.                                                                                       |

`commerce_stock_changes` and `commerce_gift_changes` record every change of a balance. The statement that records a change comes with the one that applies it, from `moveStock` or `moveCredit` in `balances.ts`. Never insert into these tables without it. The tables refuse to hold more than there is, so a mistake fails the whole batch.
