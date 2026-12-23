---
"@pakshi/subscriptions": minor
"@pakshi/subscriptions-runtime": minor
"@pakshi/payments-runtime": minor
"@pakshi/cli": patch
---

Passes now expose the last prepaid expiry as `paidThrough`. Stopping renewals preserves an earlier checkout that finishes later. Paid checkout callbacks include the original `createdAt` timestamp.
