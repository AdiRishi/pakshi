# Shop

Sells goods with sizes, stock, discount codes and delivery, and keeps the orders. The SDK's promises are in `packages/pakshi/src/features/shop.ts`, what the business does with orders in `src/contract/orders.ts`, and the other calls for staff in `src/contract/staff.ts`.

## How it works

- **Products are content.** `defineSite` adds the collections `shop/products` and `shop/categories` to the definition (`packages/definition/src/site/shop.ts`). So drafts, languages, versions, planned prices, addresses, previews, the sitemap and pictures come from `modules/data`, and staff edit them with `content.*`. The ID of an item in `variants` is the ID of the variant.
- **The rest has its own tables.** Stock, carts, codes, delivery and orders change while people buy, so a draft makes no sense for them. `src/tables.ts` says what each table is for.
- **The payment engine does everything about money,** and knows nothing about goods. `src/checkout/pay.ts` saves the draft and starts its payment in one transaction. `src/orders/paying.ts` hears each time that the money of an order changes, asks for all of its payments, and lets the order follow. `src/orders/steps.ts` has the steps, each in the transaction of whoever takes it. So an order is paid at the same moment as its money arrives.
- **Prices are worked out at the server,** from what is published now. `src/prices/now.ts` says what a variant costs, for every list, cart and checkout. `src/rules/totals.ts` has the rule for codes, delivery and rounding, and `src/rules/tax.ts` the one for tax. Each line has its tax by itself, and the delivery is a line too. The rate comes from `shop_tax_rates`, which gets it from the site's code with each release. An order keeps the rate that it was made with. The page sends back what it showed, and if that isn't true any more, the buyer sees the new numbers first.

## Stock

`shop_variants.stock` is how many can still be sold. The things of an order are out of it once the order is placed. What a draft keeps while its buyer pays is in `shop_holds`, and still in the stock, until `held_until`.

- A draft never keeps more than there is beside the others (`src/orders/holds.ts`). As long as it keeps its things, nobody can take them. If staff count less while several people pay, the older drafts go first.
- **Whoever has paid gets an order,** also if their time was over and others have the last one. Then the stock goes below zero. That is how many pieces are missing, and staff see it on the first page.
- A discount code works the same way: a hold while somebody pays, and `used` once the order is placed. Late money can bring it over its limit.
- A variant belongs to one product. The batch that publishes a product takes its variants, and stops if another product has one.
- Staff change the stock by the difference between what they saw and what they typed, so a sale in between is never lost. The page must show the number of now when they start to type, so Studio asks again every 30 seconds.

## States of an order

An order is a `draft` while the buyer decides and pays. It is `placed` once their money is there or on its way, and gets its number then. So there are no gaps for those who never paid. `shop_last_number` jumps 10,000 ahead after a backup was put back, because buyers may have the numbers in between.

- `paid_at` is when the money covered all of it. The site and staff see an order from then on. Until then staff see it among those that the bank still has.
- If staff take back money that never came, an order that wasn't sent waits again: it has no `paid_at`, and `pay_until` says for how long. It keeps its number and its things. The job `shop.close_unpaid` ends it then, with an email. If it is packed, staff decide.
- `shop_parcels` has the one parcel of an order, and `fulfilment_state` is a copy of its state, for the lists. A step back keeps the tracking link for staff, and the site sees it only for an order that was sent. `told_at` is when the buyer last heard of a step.
- A line keeps what is left of its value and tax (`unbilled_value`, `unbilled_taxes`). Pieces that come back or never leave take their part with them, and the last one takes the rest (`src/rules/books.ts`). So all parts add up to what the line cost.

Each step of staff names the status that it fits, and the batch stops if the order has another one by then. `tests/order-rules.ts` has what is always true of these tables, and `tests/integration/walk.test.ts` tries it with random steps, backups among them.

## Words

- **Things** are what is in a cart or an order, and the **subtotal** is what they cost before the discount and the delivery.
- Staff **take back** some things of an order, with the money or without. They **cancel** a whole order.
- What was **refunded** is what Pakshi or the bank gave back, or is about to. `isBack` says whether all of it has arrived, and `refundProblems` why not. Somebody who can't see payments reads it at the order.

## What the database reads

Measured with 20,000 products of three sizes and 100,000 orders of two lines, of which 150 wait to be sent. A list shows 25 products or 50 orders. The orders were measured again with 20,000 of them and one line each.

| What                                               | Rows           |
| -------------------------------------------------- | -------------- |
| Products, any page                                 | 90             |
| A search for a word that every product has         | 1,200          |
| A search for a word that 1% of them have           | 1,700          |
| Two such words                                     | 2,200 to 2,900 |
| The cart, or a change of it                        | 16 to 26       |
| From the cart to the payment page                  | 160            |
| Orders, any page of any view                       | 750 to 1,100   |
| An order by its number or a part of a phone number | 14             |
| Orders by a name                                   | 1,900          |
| Orders by a name and a surname                     | 2,900          |
| Orders with how many there are                     | all of them    |
| Orders by their amount                             | 8 for each     |
| The orders of a day (1,440) as a file              | 11,500         |
| What is nearly gone, 50 variants                   | 170            |

`src/finding/terms.ts` does both searches. If fewer than 1,000 products or orders have one of the words, it starts from those. Otherwise it walks through the newest until the page is full. That takes longest for words that are common alone and rare together.

## Good to know

- The search and the categories follow a few seconds after somebody publishes, through the job `shop.write_terms`. The list of all products and the product itself are right at once.
- The names of options, such as "Size" and "S", are the same in every language.
- A shop sells in the first currency of `payments.currencies`.
- An order to collect that is packed is `ready` only for staff. The buyer has an email with the place and the times of the delivery, and the site still sees it as `paid`.
- The views "To send" and "To collect" come with the oldest first, and all others with the newest first. If buyers have paid for more than there is, the latest orders have to wait (`src/staff/missing.ts`).
- The email about a step waits for half a minute if the person can still take the step back. The job looks again whether the step is still true, and only then writes `told_at`.
- Any part of a phone number is found, because each of its ends is a term of the order (`src/orders/terms.ts`). From eight digits on, or with a plus, staff find it with the code of the country and without, whichever the buyer wrote.
- A typed order number has that order first, and then the orders with these digits in their phone number.
- The database adds up the sales of a time. `shop.export_orders` has all of its orders in memory, so it takes 10,000 at most.
- `shop.tidy` deletes carts that nobody touched for 30 days, and drafts and unpaid orders after the same time.
- `src/pretend.ts` fills in the page for `pakshi/testing`.
- An account makes one order at a time. If a guest signs in to an account that has an open order, the guest's order keeps its goods only while they pay for it.
- `shop_order_lines.to_send` and `fulfilment_state` follow from the order and its parcel. Whatever changes one of those calls `countToSend` in the same batch.

## Folders

| Folder      | What it does                                                          |
| ----------- | --------------------------------------------------------------------- |
| `contract`  | The calls of the site and of staff                                    |
| `rules`     | Totals, tax, codes and what is left of a line, without I/O            |
| `catalogue` | Products as the site sees them, how they are found, and the stock     |
| `cart`      | The cart and its code, and what signing in does to it                 |
| `finding`   | The search by words, and the pages of a list                          |
| `checkout`  | The page for the address and the delivery, and the way to the payment |
| `orders`    | Orders, what their payment does to them, and the emails about them    |
| `staff`     | Everything that staff do                                              |
