import { mkdir, readFile, writeFile } from "node:fs/promises"

const declarations = await readFile(
  new URL(import.meta.resolve("@repo/subscriptions-contract/declarations")),
  "utf8",
)
await mkdir("dist", { recursive: true })
await writeFile(
  "dist/index.d.ts",
  declarations + 'export declare const id: "subscriptions"\n',
)
await writeFile("dist/index.js", 'export const id = "subscriptions"\n')
