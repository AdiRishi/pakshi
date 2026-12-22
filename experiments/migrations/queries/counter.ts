import { adjust } from "../atomic/seats.mjs"

type Count = { remaining: number; version: number }
type Execute = (
  sql: string,
  params: (number | string)[],
) => Promise<Count | null>

export function classCounters(one: Execute) {
  async function increment(
    id: string,
    { remaining: delta }: Pick<Count, "remaining">,
  ) {
    if (!Number.isSafeInteger(delta) || delta === 0)
      throw new RangeError("Expected a nonzero integer")
    const record = await one(adjust + " RETURNING remaining,version", [
      delta,
      id,
      Math.max(0, -delta),
    ])
    return record
      ? ({ status: "applied", record } as const)
      : ({ status: "not-applied" } as const)
  }
  return { increment }
}
