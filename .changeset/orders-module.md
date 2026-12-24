---
"@pakshi/orders": minor
"@pakshi/orders-runtime": minor
"@pakshi/order-service": minor
"@pakshi/payments-runtime": patch
"@pakshi/runtime": minor
"@pakshi/staff": minor
"@pakshi/cli": minor
---

Orders is now an ordinary module. A site needs no change. The staff client calls it as `staff.orders("get", { orderId })`.

Goods from a cancelled or returned order go back to stock in a job. If that fails for about six hours, the order says so in Studio and staff can try again. `stockReturn` replaces `stockPending` and is `"pending"`, `"failed"` or `null`.

Module authors can start a staff operation with `personInStudio` from `@pakshi/runtime`, so that a deployment token cannot use it. A module's table whose name starts with `<module>_private_` stays out of backups. The next release makes it again, empty, in a restored database.
