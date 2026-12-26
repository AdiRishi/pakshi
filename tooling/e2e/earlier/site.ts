import { content, defineSite, field, money, records, refused } from "pakshi";
import { createSiteWorker, endHandlers, startHandlers } from "pakshi/worker";

/** A small site that uses most of what a site asks a Runtime for. `build-earlier.ts` keeps it as it is now. */
const site = defineSite({
  name: "Raga House",
  timeZone: "Asia/Kolkata",
  languages: ["en-IN"],
  email: { from: "hello@raga.example" },
  accounts: { join: "anyone", signInWith: ["email"] },
  payments: { currencies: { INR: "stripe" } },
  data: {
    concerts: content({
      path: "/concerts/$slug",
      fields: {
        title: field.text(),
        slug: field.slug({ from: "title" }),
        starts: field.datetime(),
        price: field.money({ currency: "INR" }),
        places: field.number({ min: 1 }),
        about: field.richText({ optional: true }),
      },
    }),
    bookings: records({
      fields: {
        concertId: field.reference({ to: "concerts" }),
        name: field.text(),
        email: field.text({ format: "email" }),
        people: field.number({ min: 1, max: 4 }),
        isPaid: field.boolean({ default: false }),
        ticket: field.privateLink({ path: "/tickets/$token" }),
      },
      unique: [["concertId", "email"]],
      capacity: { max: { concertId: "places" }, counts: "people" },
    }),
  },
});

startHandlers("site.ts");
site.on("payment.paid", {
  name: "Mark it as paid",
  async run({ created }) {
    for (const { id } of created.bookings)
      await site.system.data.bookings.update(id, { isPaid: true });
  },
});
endHandlers("site.ts");

async function listConcerts() {
  const { items } = await site.data.concerts.list({ limit: 10, orderBy: { starts: "asc" } });
  return Promise.all(
    items.map(async ({ id, title, starts, price, about }) => ({
      id,
      title,
      starts: starts.toISOString(),
      price: price.text,
      about: about?.plain ?? null,
      left: await site.data.bookings.left({ concertId: id }),
    })),
  );
}

async function book(form: URLSearchParams) {
  const concert = await site.data.concerts.get({ id: form.get("concert") ?? "" });
  if (!concert) return { problem: "not_found" };
  const people = Number(form.get("people"));
  const [name, email] = [form.get("name") ?? "", form.get("email") ?? ""];
  try {
    const { url } = await site.payments.start({
      title: concert.title,
      amount: money.times(concert.price, people),
      creates: { bookings: { concertId: concert.id, name, email, people } },
      buyer: { email },
      returnTo: "/booked",
    });
    return { url };
  } catch (error) {
    if (refused(error, "full", "duplicate", "invalid"))
      return { problem: error.code, fields: error.fields };
    throw error;
  }
}

const listGuests = async () => {
  const { items } = await site.system.data.bookings.list({
    limit: 10,
    include: { concert: true },
  });
  return items.map(({ name, people, isPaid, concert }) => ({
    name,
    people,
    isPaid,
    concert: concert?.title ?? null,
  }));
};

async function answer(request: Request) {
  const { pathname, searchParams } = new URL(request.url);
  switch (pathname) {
    case "/":
      return Response.json(await listConcerts());
    case "/book":
      return Response.json(await book(searchParams));
    case "/guests":
      return Response.json(await listGuests());
    case "/me":
      return Response.json(await site.accounts.current());
    default:
      return new Response("Not found", { status: 404 });
  }
}

export default createSiteWorker({ site, handler: { fetch: answer } });
