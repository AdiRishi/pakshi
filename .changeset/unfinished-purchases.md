---
"@pakshi/cli": minor
"@pakshi/payments-runtime": minor
"@pakshi/runtime": minor
---

A deployment can change an offer's price or tax rate on a live standalone site. A checkout that already started keeps its price.

A release that removes Payments, Commerce, Orders, Access or Subscriptions stops while a purchase or refund still needs that module, and lists the checkout IDs.

Any module can declare `unfinished`, a query for work that can't finish without it. A release that drops the module is then refused in the same way.
