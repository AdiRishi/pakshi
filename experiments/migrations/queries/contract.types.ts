import type { createSite } from "./catalogue.ts"
import { collection } from "./schema.ts"

declare const site: ReturnType<typeof createSite>
const { list } = site.data.courses
const query = {
  where: { instructor: 7 },
  orderBy: { startsAt: "asc" },
  limit: 10,
} as const
const basic = await list(query)
basic.items[0].instructorId.toFixed()
basic.items[0].startsAt.toISOString()
// @ts-expect-error An unexpanded instructor is absent.
basic.items[0].instructor.name
const linked = await list({ ...query, include: { instructor: true } })
linked.items[0].instructor.name.toUpperCase()
linked.items[0].instructorId.toFixed()
// @ts-expect-error Only a date is valid here.
await list({ ...query, where: { startsAt: { gte: "tomorrow" } } })
// @ts-expect-error Only relationships can be included.
await list({ ...query, include: { published: true } })
// @ts-expect-error An index must name declared fields.
collection({ fields: { title: "text" }, indexes: [["name"]] })
