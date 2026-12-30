---
"pakshi": patch
"@pakshi/cli": patch
---

Choose a currency for each seller's goods limit in Studio. If the order uses another currency, market readiness reports unavailable tax and checkout omits that delivery.

Update the SDK and Runtime together. In issuer previews and saves, replace bare minor units in `goodsUpTo` with money, for example `money(135, "GBP")` for £135. Keep `null` for no limit.
