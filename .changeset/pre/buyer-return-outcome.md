---
"pakshi": patch
---

A custom order page now gets the same return outcome as Pakshi's own page and email. When staff close a return after some items arrived, `returnRequests.requests` from `site.shop.orders.get` has the state `"closed"`. Before, it was `"declined"`. Each request also has `deducts`, which says whether the shop takes the agreed return shipping off the refund. It is false when the shop declined the request before anything arrived, and when the order is cancelled.

If your order page shows its own text for each return state, add one for `"closed"`, and show `deduction` only when `deducts` is true.
