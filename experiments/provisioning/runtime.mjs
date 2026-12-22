export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname === "/banner") {
      if (!env.MEDIA) return new Response(null, { status: 404 })
      if (request.method === "POST")
        await env.MEDIA.put("banner", await request.text())
      const banner = await env.MEDIA.get("banner")
      return banner
        ? new Response(banner.body)
        : new Response(null, { status: 404 })
    }
    await env.DB.exec("CREATE TABLE IF NOT EXISTS enquiries (message TEXT)")
    if (request.method === "POST")
      await env.DB.prepare("INSERT INTO enquiries VALUES (?)")
        .bind(await request.text())
        .run()
    const rows = await env.DB.prepare(
      "SELECT message FROM enquiries ORDER BY rowid",
    ).raw()
    return Response.json(rows.flat())
  },
}
