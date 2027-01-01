---
"@pakshi/cli": patch
---

Keep a failed invoice or credit note until it is issued or staff dismiss it. Pakshi forgot the failure after 30 days and what the document needs after 60, so a later retry did nothing. It now tries again each week, and the buyer still gets the document by email.
