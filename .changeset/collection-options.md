---
"@pakshi/data-runtime": minor
"@pakshi/runtime": minor
"@pakshi/staff": minor
"pakshi": minor
---

Set `internal: true` on a collection that only the site's code should use. Studio and the staff API leave it out. A single field can be `internal` too if the collection has no `publishing`, for example to hide one that a live site can't drop yet.

Set `orderBy: { startsAt: "asc" }` on a collection for the order in which Studio opens its list. A list with a `datetime` field also has an **Upcoming** button.

Set `when` on a staff action to offer it only on records that match, in the form of a conditional unique rule. The Runtime checks it before the action runs.
