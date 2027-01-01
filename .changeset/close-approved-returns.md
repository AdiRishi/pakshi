---
"@pakshi/cli": patch
"pakshi": patch
---

Staff can decline a return after they approved it, for example when the buyer keeps the items. Before, the request stayed in **Return requests** for good, and the buyer could not ask to return those items again. Items you already received stay recorded and can still be refunded. In a staff app, call `decideReturn` with `"declined"` on the approved request.
