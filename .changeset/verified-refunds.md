---
"@pakshi/payments-runtime": minor
---

Issue full or partial refunds through the original merchant. Pending refunds reserve their share of the charge. The Runtime retries each verified refund callback with the checkout ID, refund ID and cumulative amount refunded. Use these fields to revoke only the grant that came from a fully refunded purchase.
