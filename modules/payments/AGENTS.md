# Payments

- A payer can settle someone else's bill. Keep access with the named account and check [who owns the plan](src/settling/whose.ts) before saving a payment method. [Test the payer and recipient separately](tests/integration/whose.test.ts).
- A lost reply can hide a completed refund. [Check the original transfer](src/refunding/send.ts) with its existing key. A status check must never send money.
- A restore rewinds Pakshi's books while the bank keeps its history. [Look up earlier retries](src/refunding/ask-first.ts) against the original merchant account. A replacement account cannot settle what happened on the old one. [Restore tests](tests/integration/restore.test.ts) keep the bank running across the rewind.
- Use [`askOrder` for reversible changes and `tellOrder` for completed transfers](src/settling/order-changed.ts). A Shop refusal must not undo the local record of a transfer the bank already made.
