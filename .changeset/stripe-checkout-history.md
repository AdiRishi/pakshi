---
"@pakshi/cli": patch
---

Stripe checkout history now reports the amount Stripe captured and excludes delayed payments that failed after checkout. This keeps payment alerts accurate when Pakshi compares a restored site with Stripe.
