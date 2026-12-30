---
"@pakshi/cli": patch
"pakshi": patch
---

Shop keeps the rates, limits and line amounts used to calculate tax for the payment method the buyer chose. Staff can pass the `reviewed` ID of a saved revision to `taxes.ofOrder(order, calculation)` to read that version. Omitting the ID still returns the original sale.

Update the SDK and Runtime together. The new alpha storage format requires fresh Shop order data.
