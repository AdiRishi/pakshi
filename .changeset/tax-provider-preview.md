---
"@pakshi/module": patch
"pakshi": patch
"@pakshi/cli": patch
---

Create a tax calculator with `defineTaxProvider` from `@pakshi/module` and register it in `shop.taxProviders`. Pass its ID as `calculator` to `site.system.shop.delivery.tryAddress` or the staff API's `shop.try_delivery`. The preview uses the provider's server credentials and returns its quote reference. A failed quote makes the delivery method unavailable. Checkout still uses Pakshi's rates.
