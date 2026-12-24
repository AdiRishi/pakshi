---
"@pakshi/data-runtime": minor
"pakshi": minor
---

Set `internal: true` on a collection that only the site's code should use. Studio and the staff API leave it out. A single field can be `internal` too if the collection has no `publishing`, for example to hide one that a live site can't drop yet.
