---
"@pakshi/cli": patch
"@pakshi/content-runtime": patch
"@pakshi/staff": minor
---

Studio keeps unsaved edits in the original tab when a collection gains or loses a field. Reload to review the current draft in a new tab. Custom editors must pass the names of all displayed fields in `fields` for Content writes, decisions and previews. The result is `{ status: "changed" }` when that list is out of date, and nothing is saved.

Scheduled publication now applies reviewed values and removals even when a release hides the fields before publication. Shared changes update live translations, including their image and entry references. Later draft edits stay private.
