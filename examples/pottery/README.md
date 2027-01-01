# Slake pottery

Two potters in Whitby have three seconds to sell. Every piece has one unit in stock. A buyer can read about the flaw on the shelf, see it close up on the piece page and check it again in the basket.

Use Node 26 and run these commands at the repository root.

```sh
pnpm install
pnpm example pottery
```

The shop uses simulated payments and prints email in the terminal. The workshop, pieces and addresses are fictional. Restart the example to restore the stock.

## Send one order in two parcels

1. Open the **Celadon jug**. Read about the lean, add it to the basket and check that the description of the flaw follows it there.
2. Return to the shelf and add the **Indigo cup**. Check out as `buyer@example.com` with a British address. Choose **Post within Britain** and pay £51 in the simulator. Leave the order page open.
3. Open the shop in a private window. The jug and cup should both say **Taken**.
4. In Studio, open **Orders** and choose the new order. Choose **Send only a part** and set the cup quantity to zero. Enter `JUG001`, confirm handover and mark the first parcel sent.
5. Choose **Pack last parcel**. Enter `CUP002` and send the second parcel. Reload the buyer's page. Each piece has its own tracking number. The buyer paid for delivery once.

For a pickup, buy the bowl and choose **Pick up from the workshop**. The total stays at £24. In Studio, choose **Ready to collect**. Wait for the pickup email in the terminal before marking the bowl collected.

## Put a new piece on the shelf

In Studio, open **Products** and add a piece. Include the description and close-up of its flaw, set a price and publish it. Count one in **Inventory**. Check the shelf and the piece page before you start another sale.

[The site definition](src/site.ts) adds the two required fields to the shop. [The demo](demo/seed.mjs) imports [the product files](goods/) and then [the stock counts](stock/products.csv) by SKU. It also sets the delivery charges. Editing the words on the shelf leaves the checkout price unchanged.

[The basket](src/basket.ts) uses Pakshi's cart and checkout. [The tests](tests/site.test.ts) check that another buyer sees a piece as taken during checkout and that each tracking number reaches the order page.
