---
"@pakshi/cli": patch
---

Staff can finish translating a list item or block after one of its shared choices retires. Pakshi keeps the choice already published for that item and checks the new translation against the current rules.

Review and import checks now flag changes that would empty a required list in another published language. Import checks also run the site's rules in every language the import would publish.

When an import uses item IDs to keep retired choices, include the same ID in each translation of that item.
