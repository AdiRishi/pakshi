---
"@pakshi/cli": patch
---

Show and filter number fields with all the decimal places that they allow. A latitude with `decimals: 6` no longer reads as -20.165 in Studio lists and form emails. Typing -20.164722 into its filter no longer searches from -20. A limit such as 0.0001 no longer reads as 0.
