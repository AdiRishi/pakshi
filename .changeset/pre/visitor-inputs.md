---
"pakshi": patch
---

TypeScript now catches form inputs for hidden groups and visitor account edits to fields protected by `changeNeeds`. Use a staff action or an authorized business update for those fields.

Let TypeScript infer the field options and the return types of helpers that build fields. For example, replace `field.select<Role, true>({ options, optional: true, changeNeeds: "staff.edit" })` with `field.select({ options, optional: true, changeNeeds: "staff.edit" })`. Type the choices as `readonly Role[]` if needed.
