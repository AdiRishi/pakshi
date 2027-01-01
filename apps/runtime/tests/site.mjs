function newSite() {
  return {
    definitions: [],
    audience: {},
    replies: new Map(),
    asked: 0,
    older: 0,
    failed: false,
    seen: [],
    jobs: [],
    refunds: [],
    emails: [],
    arrivals: [],
    deliveries: [],
  };
}
let site = newSite();

/** As the Runtime refused something that the button did, with the words that it has for staff. */
const full = {
  _tag: "Refusal",
  code: "full",
  message: "There isn't enough room in Bookings.",
  says: { key: "data.full.any", values: { collection: "Bookings" } },
};
// The address says what the service does.
function receive({ address, id, event, at }) {
  const { searchParams } = new URL(address);
  const lost = searchParams.has("loseFirstReply") && !site.deliveries.some((one) => one.id === id);
  site.deliveries.push({ id, event, at });
  if (lost) return { status: null, answer: "", problem: "Connection reset", after: null };
  return {
    status: Number(searchParams.get("status") ?? 200),
    answer: searchParams.get("answer") ?? "",
    problem: null,
    after: null,
  };
}
const answers = {
  "selection:audience:guests": () => ({ where: {} }),
  "action:bookings.confirm": ({ record, input, staff }) =>
    record.name === "Nobody"
      ? { refused: full }
      : { message: `${record.name} comes on ${input.day}, says ${staff.name}.` },
  "action:rooms.give-back": ({ record }) => {
    site.refunds.push(record.id);
    return { message: null };
  },
  "action:visits.tell": ({ record }) => ({ message: `Told the desk: ${record.concern}` }),
  "action:enquiries.invite": ({ record }) =>
    record.name === "Nobody" ? { refused: full } : { message: "Invited." },
  "provider:payments.birdpay": ({ question, secrets }) =>
    secrets.BIRDPAY_KEY === "right" && question.about.body === "genuine" ? null : { forged: true },
  "provider:email.send": ({ to, text }) => {
    site.emails.push({ to, text });
    return null;
  },
  "provider:webhooks.archive": receive,
  "provider:webhooks.crm": receive,
  "report:busy": () =>
    Array.from({ length: 1001 }, (_, index) => ({ day: "2027-03-01", people: index })),
};
export default {
  async fetch(request, _, { props }) {
    const { pathname } = new URL(request.url);
    if (pathname === "/reset") {
      site = newSite();
      return new Response();
    }
    if (pathname === "/hold-webhook") {
      site.delivery = {};
      return new Response();
    }
    if (pathname === "/webhook-received") {
      if (!site.delivery.reply) {
        site.delivery.received = Promise.withResolvers();
        await site.delivery.received.promise;
      }
      return new Response();
    }
    if (pathname === "/release-webhook") {
      site.delivery.reply?.resolve();
      site.delivery = undefined;
      return new Response();
    }
    if (pathname === "/emails") return Response.json(site.emails);
    if (pathname === "/refunds") return Response.json(site.refunds);
    if (pathname === "/jobs") return Response.json(site.jobs);
    if (pathname === "/asked") {
      if (site.pending && !site.asked) {
        site.pending.received = Promise.withResolvers();
        await site.pending.received.promise;
      }
      return Response.json(site.asked);
    }
    if (pathname === "/release-definition") {
      site.pending.reply.resolve();
      site.pending = undefined;
      return new Response();
    }
    if (pathname === "/audience") {
      if (!site.audience.reply) {
        site.audience.received = Promise.withResolvers();
        await site.audience.received.promise;
      }
      const { pressedBy, reply } = site.audience;
      site.replies.set(pressedBy.press, reply);
      site.audience = {};
      return Response.json(pressedBy);
    }
    if (pathname === "/answer-audience") {
      const { press, reply } = await request.json();
      site.replies.get(press).resolve(reply);
      site.replies.delete(press);
      return new Response();
    }
    if (pathname === "/seen") return Response.json(site.seen);
    if (pathname === "/deliveries") return Response.json(site.deliveries);
    if (pathname === "/arrivals") return Response.json(site.arrivals);
    if (pathname === "/deploy") {
      const { definitions, older = 0, hold = false } = await request.json();
      site.definitions = definitions;
      site.older = older;
      site.asked = 0;
      if (hold) site.pending = {};
      return new Response();
    }
    if (props.from !== "pakshi") return new Response("Not found", { status: 404 });
    if (pathname === "/pakshi/definition") {
      if (!site.definitions.length) return new Response("An empty page");
      const definition = site.definitions[site.asked++ % site.definitions.length];
      if (site.pending) {
        site.pending.reply ??= Promise.withResolvers();
        site.pending.received?.resolve();
        await site.pending.reply.promise;
      }
      return Response.json(definition);
    }
    const { handler, input, run, pressedBy } = await request.json();
    if (site.older > 0) {
      site.older -= 1;
      return Response.json({ failed: "This version has no such handler.", isUnknown: true });
    }
    if (handler.startsWith("job:")) site.jobs.push({ handler, run });
    if (handler === "job:flaky" && !site.failed) {
      site.failed = true;
      return Response.json({ failed: "Not yet." });
    }
    if (site.delivery && (handler === "provider:webhooks.crm" || handler.endsWith(":arrived"))) {
      site.delivery.reply = Promise.withResolvers();
      site.delivery.received?.resolve();
      await site.delivery.reply.promise;
    }
    site.seen.push(handler);
    if (handler === "selection:audience:friends") {
      site.audience.pressedBy = pressedBy;
      site.audience.reply = Promise.withResolvers();
      site.audience.received?.resolve();
      return Response.json(await site.audience.reply.promise);
    }
    if (handler === "webhook:arrived") site.arrivals.push(input.body.parcel);
    if (handler.endsWith(":broken")) return Response.json({ failed: "It is broken." });
    return Response.json({ ok: answers[handler]?.(input) ?? null });
  },
};
