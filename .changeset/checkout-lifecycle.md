---
"@pakshi/payment-service": minor
"@pakshi/payments-runtime": minor
"@pakshi/payments": minor
"@pakshi/commerce-runtime": minor
"@pakshi/provider-stripe": minor
"@pakshi/provider-razorpay": minor
"@pakshi/provider-mips": minor
"@pakshi/staff": minor
---

An unpaid checkout now closes after 35 minutes and gives back its stock, gift credit and basket. Call `site.checkout.cancel({ quoteId })` when the buyer wants to change the basket sooner. A payment that arrives first, or late, still completes once.

A provider's refusal shows as `rejected` instead of staying pending, and staff can try a refused refund again. A declined Razorpay card or a Stripe payment waiting for the bank keeps its payment link. A checkout ends when the bank rejects a delayed Stripe payment, or when Razorpay returns a payment it never captured.

After a database restore, `payments.reconcile({ checkoutId })` compares a saved checkout with the provider.
