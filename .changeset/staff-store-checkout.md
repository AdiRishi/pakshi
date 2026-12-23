---
"@pakshi/staff": minor
"@pakshi/payments-runtime": minor
"@pakshi/orders-runtime": minor
---

Staff can find digital purchases, check pending payments and refunds, and reverse sales paid entirely with gift credit. Staff clients must pass `balance.nextKey` as the refund idempotency key and reuse it on retries. Order lists include gift credit, and the staff client returns a copyable customer URL instead of a separate order token.
