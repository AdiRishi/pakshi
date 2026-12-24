---
"@pakshi/cli": minor
"@pakshi/data-runtime": minor
"@pakshi/content-runtime": minor
"@pakshi/forms-runtime": minor
"@pakshi/media-runtime": minor
"@pakshi/email-runtime": patch
"@pakshi/payments-runtime": patch
"@pakshi/runtime": minor
"@pakshi/staff": minor
"pakshi": minor
---

A module can give staff a page in Studio without any React code. Describe it with `page()`: its fields, a list, a form and buttons. Studio draws it, and each operation is part of the staff API.

Studio's navigation, permissions and counts now come from the site's modules, in the order of `pakshi.config.ts`. Staff land on the first entry they may use. `staff.studio("entries", null)` returns the same list to any staff app.

Labels can be text or text by language, as in `{ en: "Seats", fr: "Places" }`. The team page shows a permission in the reader's language if its module offers it.

A staff action can set `confirm`, which staff read before they agree.

A module can report what needs a person. Studio lists it under Activity and counts it in the navigation. `pakshi status` lists it for the operator of a standalone site, and a deployment prints the same list.

Staff can delete a workflow run that has ended. Its input, decisions and result go, and its reference can't start another run.

Each collection's page replaces the staff operations of the Data module.

- `POST /api/data/list` with a collection became `POST /api/data/bookings.list`.
- `data/get` is gone. List with `where: { id }` instead, for example to read the version after a save.
- The staff API no longer takes `include`. `bookings.titles` names what references point at.
- A `key` can have up to 256 characters instead of 512.
