---
"@pakshi/cli": patch
---

`entries.find` on `pakshi/staff` now refuses a collection that the member of staff can't read, unless one of your `accounts.fields` points at it. Before, someone with only `people.edit` could look up names in an enquiry form that their role doesn't include.

When staff choose an entry from a collection that they can't read, the search now looks only at its title. Before, typing a phone number could tell them which family has it. This also covers `records.choices` and `content.choices`.
