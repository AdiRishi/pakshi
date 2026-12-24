---
"@pakshi/cli": patch
"@pakshi/data-runtime": minor
"@pakshi/staff": minor
---

Staff with the new **Delete records** permission can delete a record in Studio. Studio names the record and asks first. It refuses if someone changed the record in the meantime, or if another record still refers to it.

Studio now says when a page can't load because the connection is gone, and loads it once the connection is back. A list that is already on screen stays there. If **Load more** fails, the list says why.

If the reply to **Add record** was lost and someone then changed the record, saving again says so instead of "Saved". A unique rule on fields that the form doesn't show now gives a message too.
