---
"@pakshi/cli": patch
"pakshi": patch
---

The account and subscription pages now show a pending refund until the provider confirms it or staff record repayment. Use `payment.goingBack`, `payment.confirmed` and `payment.disputed` to show the same amounts on your site. The existing `payment.refunded` total includes all three. A payer or record owner can see these amounts without seeing the other person's details.

Replace `payment.refunded` handlers with `refund.approved` for decisions or `refund.succeeded` for provider confirmations. Each original payment in a decision shares the same `approval` ID. A provider dashboard transfer can settle several approvals. Each success reports that approval's share with the same transfer `reference`. The provider's timestamp `at` can precede confirmation. A free cancellation sends only the decision. A provider confirmation does not tell you when the buyer's bank credits the money. The `refund.` prefix is now reserved for Pakshi events.
