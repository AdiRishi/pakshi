---
"@pakshi/cli": minor
"@pakshi/data-runtime": minor
"@pakshi/forms-runtime": minor
"@pakshi/email-runtime": patch
"@pakshi/runtime": minor
"@pakshi/staff": minor
"pakshi": minor
---

A module can give staff a page in Studio without any React code. Describe it with `page()`: its fields, a list, a form and buttons. Studio draws it, and each operation is part of the staff API.

Studio's navigation, permissions and counts now come from the site's modules, in the order of `pakshi.config.ts`. Staff land on the first entry they may use. `staff.studio("entries", null)` returns the same list to any staff app.

Labels can be text or text by language, as in `{ en: "Seats", fr: "Places" }`. The team page now shows every permission in the reader's language.

A staff action can set `confirm`, which staff read before they agree.
