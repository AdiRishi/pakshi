import { cp, mkdtemp, rm, readFile, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"

export const model = "src/collections/courses.ts"
export const route = "src/card.ts"

export async function project(t) {
  const root = await mkdtemp(resolve(".scratch-"))
  t.after(() => rm(root, { recursive: true, force: true }))
  await cp("example", root, { recursive: true })
  return {
    root,
    read: (path) => readFile(join(root, path), "utf8"),
    save: (path, text) => writeFile(join(root, path), text),
  }
}
