---
"@pakshi/cli": patch
"pakshi": patch
---

The account and subscription pages now show a pending refund until the provider confirms it or staff record repayment. Use `payment.goingBack`, `payment.confirmed` and `payment.disputed` to show the same amounts on your site. The existing `payment.refunded` total includes all three.
