import { copyFile, mkdir } from "node:fs/promises"

await mkdir("dist", { recursive: true })
await copyFile(
  new URL(import.meta.resolve("@repo/subscriptions-contract/contract")),
  "dist/contract.js",
)
