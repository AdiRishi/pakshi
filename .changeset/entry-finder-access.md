---
"@pakshi/cli": patch
---

`entries.find` on `pakshi/staff` now refuses a collection that the member of staff can't read, unless one of your `accounts.fields` points at it. Before, someone with only `people.edit` could look up names in an enquiry form that their role doesn't include. Studio never offered this.
