import { execFile } from "node:child_process"
import { cp, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import test from "node:test"
import { promisify } from "node:util"
import { publicTypes } from "./contracts.mjs"

test("an isolated site uses the package's public Date type without Effect or a dev server", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "pakshi-consumer-"))
  t.after(() => rm(root, { recursive: true, force: true }))
  await cp("example", root, { recursive: true })
  await writeFile(
    join(root, "package.json"),
    JSON.stringify({ type: "module" }),
  )
  await writeFile(join(root, "field-values.d.ts"), publicTypes())
  await writeFile(
    join(root, "consumer.ts"),
    `
    import {newCourse} from "./src/card.ts"
    declare const site:Parameters<typeof newCourse>[0]
    const course=await newCourse(site)
    course.startsAt.toISOString()
    // @ts-expect-error The SDK accepts Date, even when JSON uses a string.
    await site.data.courses.create({title:"Yoga",startsAt:"2027-01-01",published:false})
    // @ts-expect-error This collection is absent.
    site.data.posts
  `,
  )
  await promisify(execFile)(resolve("node_modules/.bin/tsc"), ["-p", root], {
    cwd: root,
  })
})
