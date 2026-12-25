# Shop

Sells goods with sizes, stock, discount codes and delivery, and keeps the orders. The SDK's promises are in `packages/pakshi/src/features/shop.ts`, and the calls for staff in `src/contract/staff.ts`.

## How it works

- **Products are content.** `defineSite` adds the collections `shop/products` and `shop/categories` to the definition (`packages/definition/src/site/shop.ts`). So drafts, languages, versions, planned prices, addresses, previews, the sitemap and pictures come from `modules/data`, and staff edit them with `content.*`. The ID of an item in `variants` is the ID of the variant.
- **The rest has its own tables.** Stock, carts, codes, delivery and orders change while people buy, so a draft makes no sense for them. `src/tables.ts` says what each table is for.
- **The payment engine does everything about money.** `src/checkout/pay.ts` gives it one sale with a line for each thing. `src/orders/goods.ts` answers when the engine needs the goods kept, delivered or released, or the order cancelled. Its statements are in the engine's own batches, so an order is paid at the same moment as its money arrives.
- **Prices are worked out at the server,** from what is published now. `src/rules/totals.ts` has the one rule for tax, codes, delivery and rounding. The page sends back what it showed, and if that isn't true any more, the buyer sees the new numbers first.

## Stock

`shop_variants.stock` is how many can be sold. `shop_held` is what is kept for people who are paying, and it is still in the stock.

- Whoever kept something first comes first. A hold only counts those before it. So a buyer who is paying loses nothing to a later one, also when staff find out that there is less than they thought.
- An order that asks for more, or whose time ran out, goes to the end of the queue.
- When the money arrives, the same check runs again in the same batch. An order's own things count at any time, because late money can come after they were kept. If the goods are gone, the engine gives everything back.
- A discount code works the same way. Whoever goes on to pay with it has it until `pays_until`, and `refuseUsedUp` looks at the limit in the batch that delivers.
- A variant belongs to one product. The batch that publishes a product takes its variants, and stops if another product has one.
- Staff change the stock by the difference between what they saw and what they typed, so a sale in between is never lost. The page must show the number of now when they start to type, so Studio asks again every 30 seconds.

## States of an order

`open` while the buyer decides, `processing` while the bank takes its time, then `paid`, `sent` or `collected`, or `cancelled`. `closed` was never paid. The site and staff see an order from `paid` on.

Each step of staff names the status that it fits, and the batch stops if the order has another one by then. A step back keeps `tracking_url` for staff, and the site sees it only for an order that was sent. `told_at` is when the buyer last heard of a step, so Studio says so before they hear of it again.

An order gets its number when the buyer goes on to pay. So there is a gap for each one that nobody paid. `shop_last_number` never goes back, and it jumps 10,000 ahead after a backup was put back, because buyers may have the numbers in between.

## Words

- **Things** are what is in a cart or an order, and the **subtotal** is what they cost before the discount and the delivery.
- **Goods** is what the payment engine calls an order.
- Staff **take back** some things of an order, with the money or without. They **cancel** a whole order.
- What was **refunded** is what Pakshi or the bank gave back, or is about to. `isBack` says whether all of it has arrived, and `refundProblems` why not. Somebody who can't see payments reads it at the order.

## What D1 reads

Measured with 20,000 products of three sizes and 100,000 orders of two lines, of which 150 wait to be sent. A list shows 25 products or 50 orders.

| What                                       | Rows           |
| ------------------------------------------ | -------------- |
| Products, any page                         | 90             |
| A search for a word that every product has | 1,200          |
| A search for a word that 1% of them have   | 1,700          |
| Two such words                             | 2,200 to 2,900 |
| The cart, or a change of it                | 16 to 26       |
| From the cart to the payment page          | 160            |
| Orders, any page or status                 | 400            |
| An order by its number or email            | 17             |
| Orders by a name                           | 1,500 to 7,000 |
| Orders by a name and a surname             | 11,000         |
| The orders of a day (1,440) as a file      | 11,500         |
| What is nearly gone, 50 variants           | 170            |

`src/finding/terms.ts` does both searches. If fewer than 1,000 products or orders have one of the words, it starts from those. Otherwise it walks through the newest until the page is full. That takes longest for words that are common alone and rare together.

## Good to know

- The search and the categories follow a few seconds after somebody publishes, through the job `shop.write_terms`. The list of all products and the product itself are right at once.
- The names of options, such as "Size" and "S", are the same in every language.
- A shop sells in the first currency of `payments.currencies`.
- `ready_at` is only for staff: the order is packed, and the buyer has an email with the place and the times of the delivery. The site still sees it as `paid`.
- Orders that wait come with the oldest first, and all other lists of orders with the newest first.
- D1 adds up the sales of a time. `shop.export_orders` has all of its orders in memory, so it takes 10,000 at most.
- `shop.tidy` deletes carts that nobody touched for 30 days, and the orders and payments that nobody made of them.
- `src/pretend.ts` fills in the page for `pakshi/testing`.
- An account makes one order at a time. If a guest signs in to an account that has an open order, the guest's order keeps its goods only while they pay for it.
- `shop_order_lines.to_send` follows from the state of the order. Whatever changes a state calls `countToSend` in the same batch.

## Folders

| Folder      | What it does                                                                                                                                                                                            |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `contract`  | The calls of the site and of staff                                                                                                                                                                      |
| `rules`     | Totals, codes and shares, without I/O. Also the rules of the order model that replaces them: prices, tax, promotions, delivery, the books of a line and the states of an order. Nothing calls those yet |
| `catalogue` | Products as the site sees them, how they are found, and the stock                                                                                                                                       |
| `cart`      | The cart and its code, and what signing in does to it                                                                                                                                                   |
| `finding`   | The search by words, and the pages of a list                                                                                                                                                            |
| `checkout`  | The page for the address and the delivery, and the way to the payment                                                                                                                                   |
| `orders`    | Orders, what their payment does to them, and the emails about them                                                                                                                                      |
| `staff`     | Everything that staff do                                                                                                                                                                                |
