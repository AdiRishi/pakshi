# Create and reopen a course

## Sub-features

Inspect field documentation, create a draft, read a date, and display the saved title.

## How to get to it (user POV)

Use the course helpers in `example/src/card.ts` through the local Vite host. The guide lists the available fields.

## Driving it with Node

```bash
node --input-type=module <<'JS' | tee "$evidence/course.log"
import assert from "node:assert/strict"
import { resolve } from "node:path"
import { start } from "./dev.mjs"
const app = await start(resolve("example"))
try {
  const page = await app.card()
  const course = await page.newCourse(await app.connect())
  console.log("Created", course)
  const reader = await app.connect()
  const saved = await reader.data.courses.get(course.id)
  const title = await page.courseCard(reader, course.id)
  console.log("Reopened", saved, "Card", title)
  assert.equal(saved.id, course.id)
  assert.equal(saved.published, false)
  assert.equal(saved.startsAt.toISOString(), "2027-01-01T09:00:00.000Z")
  assert.equal(title, "MORNING YOGA")
} finally {
  await app.close()
}
JS
```

## Gotchas

The second client must use the same host instance. Restarting the host clears records. This checks the card helper's output, not browser rendering.
