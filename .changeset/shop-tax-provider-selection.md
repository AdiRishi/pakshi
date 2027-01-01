---
"@pakshi/module": patch
"pakshi": patch
"@pakshi/cli": patch
---

Use `site.system.shop.taxes.providers()` to check installed calculators and `setProvider({ country, provider, expected })` to change the calculator for a destination. Pass the previous choice as `expected`. A null choice uses Pakshi. The staff API exposes the same operations as `taxes.providers` and `taxes.set_provider`.

Checkout, drafts and exchanges use the saved choice where the seller collects tax. If the selected service cannot quote, the affected offer is unavailable. Order edits keep the original calculator. Read the accepted quote reference and amounts with `taxes.ofOrder`. Providers can set `expiresAt` in milliseconds since the Unix epoch.

Delivery tests use the saved choice by default. Pass `calculator: "pakshi"` or an installed ID to compare calculators without changing the choice.
