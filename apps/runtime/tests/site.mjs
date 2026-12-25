/** Stands in for a site. It remembers what the Runtime asked, and fails once if a handler says so. */
let failed = false;
const seen = [];
const answers = {
  "action:bookings.confirm": ({ record, input, staff }) =>
    record.name === "Nobody"
      ? { refused: "Nobody can't come." }
      : { message: `${record.name} comes on ${input.day}, says ${staff.name}.` },
  "report:busy": () =>
    Array.from({ length: 1001 }, (_, index) => ({ day: "2027-03-01", people: index })),
};
export default {
  async fetch(request) {
    if (new URL(request.url).pathname === "/seen") return Response.json(seen);
    if (request.headers.get("Authorization") !== "Bearer shared")
      return new Response("Not found", { status: 404 });
    const { handler, input } = await request.json();
    if (handler === "job:flaky" && !failed) {
      failed = true;
      return Response.json({ failed: "Not yet." });
    }
    seen.push(handler);
    if (handler === "job:broken") return Response.json({ failed: "It is broken." });
    return Response.json({ ok: answers[handler]?.(input) ?? null });
  },
};
