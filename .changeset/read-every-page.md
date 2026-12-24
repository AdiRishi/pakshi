---
"pakshi": minor
"@pakshi/content": minor
"@pakshi/cli": minor
"create-pakshi": patch
---

Read every record that matches with `for await (const booking of site.data.bookings.all({ where, orderBy }))`. `site.content` has the same call for published entries. The loop may change or delete the records it reads.
