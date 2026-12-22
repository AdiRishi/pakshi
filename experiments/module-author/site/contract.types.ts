import type { Site as BasicSite } from "../generated/basic.js"
import type { Site } from "../generated/site.js"

declare const basic: BasicSite
declare const site: Site

// @ts-expect-error This site did not enable subscriptions.
basic.subscriptions.current()
// @ts-expect-error Internal grant operations are absent from the site contract.
void site.access.set
// @ts-expect-error A customer comes from the session.
site.subscriptions.current("someone-else")
// @ts-expect-error Resource identifiers must be strings.
site.access.has(42)
