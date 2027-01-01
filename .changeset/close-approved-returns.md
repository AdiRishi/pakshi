---
"@pakshi/cli": patch
"pakshi": patch
---

Staff can close a return they approved, for example when the buyer keeps the items. Before, the request stayed in **Return requests** for good, and the buyer could not ask to return those items again. Items you already received stay recorded and can still be refunded. The buyer's email says what arrived and whether return shipping is still deducted.

If you cancel an order with an open return request, you can decline or close the request and the buyer gets your reply by email. You can no longer approve it.

In a staff app, call `decideReturn` with the new decision `"closed"`. `"declined"` still only answers a pending request, so it cannot undo an approval that a colleague made in the meantime.
