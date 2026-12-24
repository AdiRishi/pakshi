---
"@pakshi/commerce-runtime": minor
"@pakshi/orders-runtime": minor
"@pakshi/commerce": minor
"@pakshi/orders": minor
"@pakshi/staff": minor
---

Each variant now has a `taxClass`, and each region's tax rule sets a rate for every class with `rates: { standard: 2000, zero: 0 }`. Class names are lowercase. Quotes and orders store the promotion share, tax and total of each line. Orders report the `returnedValue` of goods that came back, and Studio suggests it as the refund unless that would reverse the whole purchase.
