const fields = new Map([
  ["sessions", "remaining"],
  ["bookings", "session_id"],
  ["members", null],
])

export async function prepare(key, changes) {
  if (
    typeof key !== "string" ||
    !key ||
    !Array.isArray(changes) ||
    changes.length < 1 ||
    changes.length > 16
  )
    throw new TypeError("Expected a key and 1 to 16 records")
  const targets = new Set()
  const plan = changes.map((change) => {
    const { collection, id, version } = change
    const field = fields.get(collection)
    if (
      field === undefined ||
      typeof id !== "string" ||
      !id ||
      !Number.isSafeInteger(version) ||
      version < 1
    )
      throw new TypeError("Invalid record reference")
    if (
      Object.keys(change).some(
        (k) => !["collection", "id", "version", field].includes(k),
      )
    )
      throw new TypeError("Unexpected field")
    const target = collection + ":" + id
    if (targets.has(target)) throw new TypeError("Duplicate target")
    targets.add(target)
    const value = field === null ? null : change[field]
    if (
      (field === "remaining" && !Number.isSafeInteger(value)) ||
      (field === "session_id" && (typeof value !== "string" || !value))
    )
      throw new TypeError("Invalid field value")
    return { collection, id, version, field, value }
  })
  plan.sort((a, b) => {
    const x = a.collection + ":" + a.id,
      y = b.collection + ":" + b.id
    return x < y ? -1 : x > y ? 1 : 0
  })
  const bytes = new TextEncoder().encode(JSON.stringify(plan))
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))
  return {
    plan,
    digest: Array.from(hash, (n) => n.toString(16).padStart(2, "0")).join(""),
  }
}

export const receiptSchema = `CREATE TABLE commits(
  request_id TEXT PRIMARY KEY NOT NULL,
  digest TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','conflict','committed'))
)`
