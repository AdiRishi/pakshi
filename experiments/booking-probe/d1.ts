import { Miniflare, convertV4MiniflareOptions } from "miniflare"
export const mf = new Miniflare(
  convertV4MiniflareOptions({
    modules: true,
    compatibilityDate: "2026-12-01",
    script: "export default { fetch() { return new Response('ok') } }",
    d1Databases: ["DB"],
  }),
)
