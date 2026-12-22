export async function scriptName(hostname: string) {
  const bytes = new TextEncoder().encode(hostname)
  const digest = await crypto.subtle.digest("SHA-256", bytes)
  const key = Array.from(new Uint8Array(digest, 0, 24), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("")
  return "site-" + key
}

export default {
  async fetch(request, scripts) {
    const host = new URL(request.url).hostname
    const script = await scriptName(host)
    if (host.endsWith(".preview.example")) {
      const match = /^p([0-9]{10})-[a-z0-9]+\.preview\.example$/.exec(host)
      if (!match || Date.now() >= Number(match[1]) * 1000)
        return new Response(null, { status: 404 })
    }
    const site = scripts[script]
    if (!site) return new Response(null, { status: 404 })
    return site.fetch(request)
  },
} satisfies ExportedHandler<Record<string, Fetcher>>
