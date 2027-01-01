---
"@pakshi/cli": patch
"pakshi": patch
---

Studio keeps your edits when a colleague changes an order. Review the latest buyer, delivery or pickup details, then reapply your edits before saving.

Callers of `orders.change_buyer` must now pass the `revision` from the `orders.get` result used to fill the form. If the order changes, review the new details before trying again.
