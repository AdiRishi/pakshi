---
"@pakshi/commerce": minor
"@pakshi/commerce-runtime": minor
"@pakshi/staff": minor
"@pakshi/cli": minor
---

Commerce is now an ordinary module. A site needs no change. A release without Payments or Orders stops and names the missing module.

The staff client calls it as `staff.commerce("overview", null)` and `staff.commerce("saveProduct", input)`. A deployment token can use these operations.
