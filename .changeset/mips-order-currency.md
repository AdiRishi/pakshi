---
"@pakshi/cli": patch
---

mIPS now checks the currency code and decimal places in both the merchant settings and payment replies. If mIPS returns a symbol instead of a code, Pakshi keeps the payment unresolved and checks again.
