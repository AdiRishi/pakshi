import type config from "../pakshi.config.ts"
import type { Client } from "../sdk.ts"

type Site = Client<typeof config>

export async function courseCard(site: Site, id: string) {
  const course = await site.data.courses.get(id)
  if (!course) return null
  return course.title.toUpperCase()
}

export function newCourse(site: Site) {
  return site.data.courses.create({
    title: "Morning yoga",
    startsAt: new Date("2027-01-01T09:00:00Z"),
    published: false,
  })
}
