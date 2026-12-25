# Shop

Sells goods with sizes, stock, discount codes and delivery, and keeps the orders. The SDK's promises are in `packages/pakshi/src/features/shop.ts`, and the calls for staff in `src/contract/staff.ts`.

## How it works

- **Products are content.** `defineSite` adds the collections `shop/products` and `shop/categories` to the definition (`packages/definition/src/shop.ts`). So drafts, languages, versions, planned prices, addresses, previews, the sitemap and pictures come from `modules/data`, and staff edit them with `content.*`. The ID of an item in `variants` is the ID of the variant.
- **The rest has its own tables.** Stock, carts, codes, delivery and orders change while people buy, so a draft makes no sense for them. `src/tables.ts` says what each table is for.
- **The payment engine does everything about money.** `src/checkout/pay.ts` gives it one sale with a line for each thing. `src/orders/goods.ts` answers when the engine needs the goods kept, delivered, released or taken back. Its statements are in the engine's own batches, so an order is paid at the same moment as its money arrives.
- **Prices are worked out at the server,** from what is published now. `src/rules/totals.ts` has the one rule for tax, codes, delivery and rounding. The page sends back what it showed, and if that isn't true any more, the buyer sees the new numbers first.

## Stock

`shop_variants.stock` is how many can be sold. `shop_held` is what is kept for people who are paying, and it is still in the stock.

- Whoever kept something first comes first. A hold only counts those before it. So a buyer who is paying loses nothing to a later one, also when staff find out that there is less than they thought.
- An order that asks for more, or whose time ran out, goes to the end of the queue.
- When the money arrives, the same check runs again in the same batch. If the goods are gone, the engine gives everything back.
- Staff change the stock by the difference between what they saw and what they typed, so a sale in between is never lost.

## States of an order

`open` while the buyer decides, `processing` while the bank takes its time, then `paid`, `sent` or `collected`, or `cancelled`. `closed` was never paid. The site and staff see an order from `paid` on.

An order gets its number when the buyer goes on to pay. So there is a gap for each one that nobody paid.

## What D1 reads

Measured with 10,000 products of three sizes and 100,000 orders of two lines. A list shows 25 products or 50 orders.

| What                                       | Rows           |
| ------------------------------------------ | -------------- |
| Products, any page                         | 140            |
| A category of 9,990 products               | 190            |
| A search for a rare word                   | 100 to 170     |
| A search for a word that every product has | 20,200         |
| One product                                | 16             |
| The cart, or a change of it                | 9 to 16        |
| The checkout, up to the payment page       | 19 to 43       |
| Orders, any page or status                 | 450 to 550     |
| An order by its number or email            | 17 to 77       |
| Orders by a name                           | 1,600 to 3,800 |
| The orders of a day (1,440) as a file      | 15,800         |

## Good to know

- The search and the categories follow a few seconds after somebody publishes, through the job `shop.write_terms`. The list of all products and the product itself are right at once.
- The names of options, such as "Size" and "S", are the same in every language.
- A shop sells in the first currency of `payments.currencies`.
- A buyer who collects an order gets no email when it is ready. The way of delivery says where and when.
- `shop.tidy` deletes carts that nobody touched for 30 days, and the orders and payments that nobody made of them.
- `checkOutAsBuyer` fills in the page for `pakshi/testing`.

## Folders

| Folder      | What it does                                                               |
| ----------- | -------------------------------------------------------------------------- |
| `contract`  | The calls of the site and of staff                                         |
| `rules`     | Totals, codes and shares, without I/O                                      |
| `catalogue` | Products as the site sees them, how they are found, and the stock          |
| `cart`      | The cart and its code, and what signing in does to it                      |
| `checkout`  | The page for the address and the delivery, and the way to the payment      |
| `orders`    | Orders, what their payment does to them, and the email that they were sent |
| `staff`     | Everything that staff do                                                   |
