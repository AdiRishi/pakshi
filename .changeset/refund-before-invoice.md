---
"@pakshi/cli": patch
---

Issue the credit note when a refund happens before its invoice. If an invoice failed and the payment was refunded in the meantime, the buyer later got the full invoice and nothing took it back. The refund now waits for the invoice and credits it. Studio also names the missing invoice or credit note instead of pointing staff to the payment provider's keys.
