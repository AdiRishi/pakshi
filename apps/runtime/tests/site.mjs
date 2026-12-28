/** Stands in for a site. It remembers what the Runtime asked, and fails once if a handler says so. */
let failed = false;
/** The definitions that it has now, more than one during a deployment in steps. Each answers in turn. */
let deployed = [];
/** Whether it takes a long time to say what it is. */
let isSlow = false;
/** So many times in a row, a version answers that doesn't know the handler. */
let older = 0;
let asked = 0;
const seen = [];
const arrivals = [];
const deliveries = [];
let delivery;
/** As the Runtime refused something that the button did, with the words that it has for staff. */
const full = {
  _tag: "Refusal",
  code: "full",
  message: "There isn't enough room in Bookings.",
  says: { key: "data.full.any", values: { collection: "Bookings" } },
};
// The address says what the service does.
function receive({ address, id, event, at }) {
  deliveries.push({ id, event, at });
  const { searchParams } = new URL(address);
  return {
    status: Number(searchParams.get("status") ?? 200),
    answer: searchParams.get("answer") ?? "",
    problem: null,
    after: null,
  };
}
const answers = {
  "action:bookings.confirm": ({ record, input, staff }) =>
    record.name === "Nobody"
      ? { refused: full }
      : { message: `${record.name} comes on ${input.day}, says ${staff.name}.` },
  "action:rooms.give-back": () => ({ message: null }),
  "action:visits.tell": ({ record }) => ({ message: `Told the desk: ${record.concern}` }),
  "action:enquiries.invite": ({ record }) =>
    record.name === "Nobody" ? { refused: full } : { message: "Invited." },
  "provider:payments.birdpay": ({ question, secrets }) =>
    secrets.BIRDPAY_KEY === "right" && question.about.body === "genuine" ? null : { forged: true },
  "provider:webhooks.archive": receive,
  "provider:webhooks.crm": receive,
  "report:busy": () =>
    Array.from({ length: 1001 }, (_, index) => ({ day: "2027-03-01", people: index })),
};
export default {
  async fetch(request, _, { props }) {
    const { pathname } = new URL(request.url);
    if (pathname === "/hold-webhook") {
      arrivals.length = 0;
      delivery = {};
      return new Response();
    }
    if (pathname === "/webhook-received") {
      if (!delivery.reply) {
        delivery.received = Promise.withResolvers();
        await delivery.received.promise;
      }
      return new Response();
    }
    if (pathname === "/release-webhook") {
      delivery.reply?.resolve();
      delivery = undefined;
      return new Response();
    }
    if (pathname === "/seen") return Response.json(seen);
    if (pathname === "/deliveries") return Response.json(deliveries);
    if (pathname === "/arrivals") return Response.json(arrivals);
    if (pathname === "/deploy") {
      ({ definitions: deployed, isSlow = false, older = 0 } = await request.json());
      seen.length = 0;
      return new Response();
    }
    if (props.from !== "pakshi") return new Response("Not found", { status: 404 });
    if (pathname === "/pakshi/definition") {
      if (!deployed.length) return new Response("An empty page");
      if (isSlow) await scheduler.wait(5_000);
      asked += 1;
      return Response.json(deployed[asked % deployed.length]);
    }
    const { handler, input } = await request.json();
    if (older > 0) {
      older -= 1;
      return Response.json({ failed: "This version has no such handler.", isUnknown: true });
    }
    if (handler === "job:flaky" && !failed) {
      failed = true;
      return Response.json({ failed: "Not yet." });
    }
    if (delivery && (handler === "provider:webhooks.crm" || handler.endsWith(":arrived"))) {
      delivery.reply = Promise.withResolvers();
      delivery.received?.resolve();
      await delivery.reply.promise;
    }
    seen.push(handler);
    if (handler === "webhook:arrived") arrivals.push(input.body.parcel);
    if (handler.endsWith(":broken")) return Response.json({ failed: "It is broken." });
    return Response.json({ ok: answers[handler]?.(input) ?? null });
  },
};
