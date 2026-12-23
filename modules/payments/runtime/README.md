# Reconcile payments after a D1 restore

For direct offers and Commerce quotes, see [Wire checkout into a trusted Runtime](checkout.md). This procedure uses the lower-level `makePayments` service.

A provider can still accept payment through a link opened before the restore. Keep checkout closed until you have reconciled those sessions, including purchases with no recorded charge.

## Before you admit traffic

1. Follow the [host recovery procedure](../../../docs/operations/recovery.mdx#operator-procedure). Pause writes, scheduled drains, queue consumers, and older releases. Keep incoming webhooks in durable storage outside the affected D1 database. Preserve their original bodies, headers, merchant identities, and receipt times.
2. Verify the environment's **original private R2 bucket** and its complete `payments/` history. An empty or rewound bucket can make a retry look like a new purchase. Stop if you cannot establish that the evidence is current. Keep the original merchant credentials, endpoint settings, and webhook secrets available through `provider` and `previousProviders`.
3. Restore compatible code and data in isolation. Advance the host recovery generation and invalidate stale sessions and sign-in links. Reconcile current permissions, grant revocations, and customer identities before serving protected resources.
4. Run `initialize()` on the restored database. Inventory the R2 objects under `payments/keys/`. Each value identifies a checkout. Read its private `payments/attempts/<checkoutId>` record. Compare the inventory with surviving D1 records, provider records, and webhooks. Investigate gaps before allowing new provider requests. Initialization creates tables and indexes. It does not scan R2.
5. For each confirmed attempt, call `recover({ buyer, idempotencyKey })` with its saved identity and key. Check the returned checkout ID. Preserve the original terms and recipient. Keep browser actions private. A missing account, conflicting reference, or uncertain charge needs review. Never use a fresh purchase key to resolve uncertainty.
6. Process stored notices through `webhook` with the original merchant and unmodified message. If a signature has expired, request a fresh provider notice or reconcile directly with the provider. A browser return cannot establish payment.
7. Review unfinished D1 reservations before running `drain()`. It can open a reserved session or retry a refund with its original reference. Run it in controlled batches and compare the results with the provider and fulfilment records. An interrupted callback can replay. Deduplicate `fulfil` by checkout ID and `onRefund` by checkout ID and refund ID. Preserve revocations even if fulfilment retries later.
8. Reopen only when unresolved attempts can stay pending without a replacement charge and unverified grants remain disabled. Require fresh sign-in or the original verified guest credential before returning a checkout to a buyer. Resume the scheduled drains and webhook processing.

Keep recovery records, browser actions, and provider secrets out of logs and shared caches. The host owns isolation, recovery authorization, and the decision to resume traffic.

## Rehearse locally

Run these commands at the workspace root.

```sh
pnpm exec turbo run compile --filter=@pakshi/payments-runtime
pnpm --filter @pakshi/payments-runtime exec vitest run tests/integration/recovery.test.ts
```

The [Worker rehearsal](tests/integration/recovery.test.ts) uses a fresh D1 database, the surviving R2 bucket, and a simulated merchant. It replays partial and full refunds and accepts payment on a session opened before the restore. It makes no live charges.
