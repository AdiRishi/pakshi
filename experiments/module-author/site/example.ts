import type { Site } from "../generated/site.js"
import type { Site as BasicSite } from "../generated/basic.js"

export async function dashboard(site: Site) {
  return {
    membership: await site.subscriptions.current(),
    canWatch: await site.access.has("course-recording"),
  }
}

export function recording(site: BasicSite) {
  return site.access.has("course-recording")
}
