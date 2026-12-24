# Payments runtime

For Commerce quotes and direct offers, use [the trusted checkout service](checkout.md). `makePayments` is the lower-level service. Its caller owns the fulfilment records and the replay of its callbacks. Deduplicate `fulfil` by checkout ID and `onRefund` by checkout ID and refund ID.

D1 holds the only copy of each checkout. After a database restore, follow the [recovery procedure](../../../docs/operations/recovery.mdx#reconcile-payments-with-the-provider) before you admit traffic. A provider can still accept payment through a link opened before the restore.

Run the tests at the workspace root.

```sh
pnpm exec turbo run compile --filter=@pakshi/payments-runtime
pnpm --filter @pakshi/payments-runtime test
```
