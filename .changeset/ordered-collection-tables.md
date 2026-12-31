---
"pakshi": patch
"@pakshi/module": patch
"@pakshi/cli": patch
---

Choose the initial Studio columns for a form, records or content with `views: [{ table: ["company", "date", "agreedDate", "confirmed"] }]`. Studio keeps the row title first and honors saved column choices. Automatic tables now put fields from `todo` first, including checkboxes.

For self-hosted sites, update `@pakshi/cli` alongside `pakshi` and redeploy before using an ordered table.
