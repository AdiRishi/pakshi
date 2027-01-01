---
"@pakshi/cli": patch
"pakshi": patch
---

Studio keeps commas in product options such as "Blue, Grey". To enter several values at once, separate them with semicolons or paste one per line. For products with many combinations, choose the values of the variant you want to add.

Use `variantLabel(options, title)` from `pakshi/react` to show the same labels as Studio and the cart, checkout and order blocks. Omit the title to show just the options.
