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

Module authors can start a staff operation with `personInStudio` from `@pakshi/runtime`, so that a deployment token cannot use it. `privateMigrations` creates tables that a backup leaves out. The next release makes them again, empty, in a restored database. `Jobs.saveIfLost` starts a job again only if the queue no longer has it.
