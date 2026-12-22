import type { courseRecords } from "./edits.ts"
import { courseForm } from "./course-form.ts"

declare const courses: ReturnType<typeof courseRecords>
const original = await courses.get("yoga")
if (original) {
  const result = await courseForm(courses).save(original, { price: 2500 })
  if (result.status === "conflict") result.current.price.toFixed()

  // @ts-expect-error An ID alone cannot guard an update against stale edits.
  await courses.update(original.id, { changes: { price: 2500 } })
  await courses.update(original.id, {
    ifVersion: original.version,
    // @ts-expect-error A caller cannot choose the next record version.
    changes: { version: 10 },
  })
  // @ts-expect-error Publishing requires review of the exact version.
  await courseForm(courses).save(original, { status: "published" })
  // @ts-expect-error Deleting requires the version the editor reviewed.
  await courses.remove(original.id)
}
