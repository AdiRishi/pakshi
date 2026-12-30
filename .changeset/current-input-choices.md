---
"pakshi": patch
"@pakshi/cli": patch
---

Pakshi now reports invalid selection defaults when it checks a site definition. Choose a current option for a single selection or a list within the field's limit for multiple selections. Repeated choices count once.

Page actions and queries check defaults before passing them to your code, including text and number defaults. For a search box that can be blank, use `optional: true` instead of an empty text default. Clearing an optional list gives the handler an empty list.
