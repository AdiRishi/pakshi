/** Stands in for a site. It remembers what the Runtime asked, and fails once if a handler says so. */
let failed = false;
const seen = [];
export default {
  async fetch(request) {
    if (new URL(request.url).pathname === "/seen") return Response.json(seen);
    if (request.headers.get("Authorization") !== "Bearer shared")
      return new Response("Not found", { status: 404 });
    const { handler } = await request.json();
    if (handler === "job:flaky" && !failed) {
      failed = true;
      return Response.json({ failed: "Not yet." });
    }
    seen.push(handler);
    return Response.json({ ok: null });
  },
};
