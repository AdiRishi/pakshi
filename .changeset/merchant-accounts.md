---
"@pakshi/cli": minor
"@pakshi/runtime": minor
"@pakshi/payment-service": minor
"@pakshi/payments-runtime": minor
"@pakshi/stripe-runtime": minor
"@pakshi/razorpay-runtime": minor
"@pakshi/mips-runtime": minor
"@pakshi/staff": minor
---

A shop can move to a new account with the same payment provider at any time. Set the old account's ID and keys under their `OLD_` names, such as `PAKSHI_STRIPE_OLD_SECRET_KEY`. It keeps its open checkouts, refunds and disputes, and new payments go to the new account. Studio shows which account took a payment.

The settings of a payment provider are no longer saved in the site's deployment record, and nobody can read them back. A deployment doesn't need them again. Before a release goes live, Payments tries the keys that came with it. A key that doesn't work is forgotten, and the site keeps the one it had.

The CLI now names a setting that the new release doesn't read, because its name may be misspelt. It refuses the release if the setting belongs to a payment provider.

A release that removes Payments, or a module that a sale needs, now also waits until no buyer can pay an expired checkout any more. That takes up to four days with Razorpay and mIPS.

The first Runtime of a site, and one that replaces a deleted Runtime, are now checked before they have traffic.

For authors of modules: set `runtimeOnlySettings` if nobody may read the module's settings back. `Secrets.find` reads a setting that may be missing. `prepare` gets `given`, the names of the settings that the operator sets with the release. A payment provider's `connect` returns a list of accounts, and its adapter needs `check`.
