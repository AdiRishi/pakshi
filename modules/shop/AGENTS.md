# Shop orders and stock

- Placing an order commits stock while the goods remain on the shelf. Keep [shelf counts, commitments and checkout holds](src/stock/standing.ts) distinct. For kits, count complete kits using the scarcest component.
- Track dispatch and returns by order line and parcel. A variant can appear in several parcels. On cancellation, release unshipped stock. [Goods in transit](tests/integration/parcels.test.ts) can only return to stock once they come back in sellable condition.
- For failed deliveries, a carrier report alone cannot authorize a refund. [Inspect the whole parcel](tests/integration/returns.test.ts) before closing it.
- A revised order can have several receipts. Allocate refunds against the payments that funded each line and reuse any outstanding credit. Check [revised returns](tests/integration/revised-returns.test.ts) for a partial refund, a lost reply and a retry without a second credit.
