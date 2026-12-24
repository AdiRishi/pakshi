---
"@pakshi/cli": minor
"@pakshi/staff": minor
---

Studio still names a published entry after staff withdraw it, as in "Dr Marlow (withdrawn)", in the records that point at it. Before, it said "No longer available". In the staff API, `titles` returns such an entry with `withdrawn: true` when you ask for it by ID.
