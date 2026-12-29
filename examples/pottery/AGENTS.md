# Working on Slake

Run `pnpm example pottery` at the repository root. Follow [the two-parcel sale](README.md#send-one-order-in-two-parcels) with a separate browser window for the second buyer.

- Keep each piece's description and close-up of its flaw together. Check the shelf, product page and basket when changing those fields.
- Put custom fields in `goods/*.json`. Use the same SKU in `stock/products.csv`. The demo imports products before stock.
- Keep the checkout and buyer's order page in Pakshi. If you change delivery charges, update both the [demo settings](demo/seed.mjs) and the [words on the shelf](src/site.ts).

Run `pnpm check` here. Test pickup separately from postal delivery. Use the simulator and sample addresses.
