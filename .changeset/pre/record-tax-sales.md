---
"@pakshi/module": patch
"pakshi": patch
"@pakshi/cli": patch
---

Tax providers can supply `recording: { record, reverse, lookup }` in `defineTaxProvider`. Shop records numbered sales and reverses credits with the original provider, even after a change of calculator. Providers that only calculate tax need no changes.

Use `operation` as the idempotency key for each write. After a restore or an uncertain reply, Shop asks `lookup` for the reference. Return `{ pending: true }` while the result is unknown and `{ absent: true }` only when Shop can safely repeat the write.

Staff can read references in `taxes.ofOrder` and see unconfirmed entries in Studio. Keep the original provider installed with its keys for future credits.
