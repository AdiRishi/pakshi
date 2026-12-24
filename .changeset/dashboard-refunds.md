---
"@pakshi/payment-service": minor
"@pakshi/payments-runtime": minor
"@pakshi/provider-stripe": minor
"@pakshi/provider-razorpay": minor
"@pakshi/provider-mips": minor
"@pakshi/staff": minor
---

A refund made in the provider's dashboard now withdraws access, cancels an unsent order and returns gift credit, as a refund in Studio does. A lost dispute has the same effect. While a dispute is open, staff can't refund the same money.

Subscribe the provider's webhook to its refund and dispute events. Refund history includes a `kind` of `refund` or `dispute`.

A refund that the buyer's bank sends back becomes `failed`, and staff can refund the payment again. `payments.reconcile` saves a payment's refunds before the payment itself, so one drain applies both.
