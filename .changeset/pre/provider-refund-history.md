---
"@pakshi/module": patch
---

`testPaymentProvider` now checks the settled amount after a refund retry. If your provider implements `takenBack`, the test also checks that it lists the refund once with the original ID and amount. Your test company can report a pending refund first. Have it settle the refund by the lookup after the retries.
