import { createHash } from "node:crypto"

export async function migrate(db, plan) {
  await db.apply([
    "CREATE TABLE IF NOT EXISTS migration_history (owner TEXT, revision INTEGER, digest TEXT NOT NULL, PRIMARY KEY (owner, revision))",
  ])
  const history = await db.rows(
    "SELECT owner, revision, digest FROM migration_history",
  )
  const pending = []
  for (const { owner, revision, statements } of plan) {
    const digest = createHash("sha256")
      .update(JSON.stringify(statements))
      .digest("hex")
    const previous = history.find(
      (row) => row.owner === owner && row.revision === revision,
    )
    if (previous) {
      if (previous.digest !== digest)
        throw new Error(`Changed migration: ${owner}/${revision}`)
      continue
    }
    pending.push({ owner, revision, digest, statements })
  }
  for (const { owner, revision, digest, statements } of pending) {
    await db.apply(statements, [owner, revision, digest])
  }
}
