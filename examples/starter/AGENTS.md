# Working on this site

Read this page to the end. The sailing club below shows one complete Pakshi site. Adapt it to the brief. Replace the starter's sample test when you change what the homepage shows.

Before you plan, compare the brief with [what Pakshi can't do](node_modules/pakshi/docs/limits.md). For work this example leaves out, [find the job](node_modules/pakshi/docs/what-to-use.md). Search [errors](node_modules/pakshi/docs/errors.md) by message.

## How a site fits together

| File                | What is in it                                                                                                                         |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `src/site.ts`       | What the site stores and which features it has. Everything else imports `site` from it and gets its types from it, so write it first. |
| `src/*.ts`          | Queries, which read for a page, and actions, which do what a button or a form is for. Both run on the server.                         |
| `src/routes/*.tsx`  | A file for each page. `trips.$slug.tsx` is `/trips/` and any text. These are TanStack Start routes.                                   |
| `src/handlers/*.ts` | What runs without a visitor: events, jobs, and buttons in Studio. Pakshi loads every file there.                                      |
| `texts/`            | First texts for the site, which you import.                                                                                           |

### Who writes it?

Decide this first for everything that the site stores.

| Who writes it                         | Use         | Example                                     |
| ------------------------------------- | ----------- | ------------------------------------------- |
| Staff, for visitors to read           | `content()` | Articles, courses, events, a team           |
| Staff, and there is only one          | `single()`  | The homepage, opening hours, prices         |
| Your code, for a visitor or for staff | `records()` | Bookings, votes, stock, progress            |
| Staff, without a publishing step      | `records()` | Horses in a stable, households at a wedding |
| Visitors, through a form              | `form()`    | Enquiries, feedback, sign-ups               |

A page reads with a query, and a visitor changes something with an action.

## The definition

```ts title="src/site.ts"
import { content, defineSite, field, form, records, single } from "pakshi";

export const site = defineSite({
  name: "Harbour Sailing Club",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  email: { from: "crew@harboursailing.example" },
  accounts: { join: "anyone" },
  payments: { currencies: { GBP: "stripe" } },
  data: {
    home: single({
      label: "Home page",
      path: "/",
      fields: {
        headline: field.text({ default: "Harbour Sailing Club" }),
        photo: field.image({ optional: true }),
        story: field.richText({ optional: true }),
        hours: field.list({
          optional: true,
          label: "Office hours",
          fields: { day: field.text(), opens: field.time(), closes: field.time() },
        }),
      },
    }),
    trips: content({
      label: "Trips",
      path: "/trips/$slug",
      fields: {
        title: field.text(),
        slug: field.slug({ from: "title" }),
        starts: field.datetime(),
        places: field.number({ min: 1, default: 8 }),
        price: field.money({ currency: "GBP" }),
        about: field.richText(),
        chart: field.file({ private: true, optional: true, types: ["application/pdf"] }),
      },
      indexes: ["starts"],
    }),
    bookings: records({
      label: "Bookings",
      owned: true,
      whenAccountDeleted: "delete",
      fields: { tripId: field.reference({ to: "trips" }) },
      capacity: { max: { tripId: "places" } },
      unique: [["accountId", "tripId"]],
    }),
    ideas: records({
      label: "Ideas for trips",
      owned: true,
      whenAccountDeleted: "keep",
      fields: {
        text: field.text({ maxLength: 300 }),
        status: field.select({ options: ["New", "Planned", "Not this year"], default: "New" }),
      },
      todo: { status: "New" },
    }),
    questions: form({
      label: "Questions",
      fields: {
        name: field.text(),
        email: field.text({ format: "email" }),
        message: field.text({ multiline: true, maxLength: 2000 }),
      },
      notify: "staff",
    }),
  },
  pages: { look: { accent: "#0b4f6c", background: "#f6f3ec", text: "#1b1b1b" } },
});
```

- **A field is required unless it says `optional: true`.** The kinds are `text`, `slug`, `number`, `money`, `price`, `boolean`, `select`, `date`, `time`, `datetime`, `image`, `file`, `transcript`, `richText`, `reference`, `account`, `address`, `list`, `group`, `blocks`, `json`, `link` and `privateLink`.
- **A reference ends in `Id`,** or in `Ids` with `many: true`. `include: { trip: true }` adds the entry.
- Read a `single()` even before staff publish it. Handle `null` for fields without a default, including lists.
- `capacity` limits places. `unique` prevents duplicate bookings. Both hold even when two people book at once. For a weekly class, add `day: field.date()` to bookings and `day` to the unique key. Set `capacity: { max: { classId: "places" }, per: ["day"] }`. If a booking has a status, specify which states count with `where: { status: "booked" }`.
- **`owned: true` gives a record to the visitor's account.** Ordinary reads find their own. With `moderated: true`, everybody reads approved versions and `.latest` finds their own submissions. Who somebody is goes in an account field. What they may open goes in access.
- Studio uses these definitions for staff pages. Write `label` and `help` in the owner's words. `todo` counts records waiting for staff. `staff: "read"` prevents edits. `staff: "hidden"` hides the collection or field.
- **A `form()` has its answers in Studio.** `notify` sends each one to staff, and staff write the automatic reply in Studio. Visitors can submit every visitor field, even without an input on the page. Reserve fields for staff with `answered: field.boolean({ visitor: "hidden", default: false })`.
- **Signing in, the account and paying have pages of Pakshi's own.** `pages.look` gives them your colours. Link to `/pakshi/sign-in`, `/pakshi/account` and `/pakshi/sign-out` with `<a href>`. For pages of the site itself, run `npx pakshi add sign-in account`.

## Queries and actions

```ts title="src/trips.ts"
import { notFound } from "@tanstack/react-router";
import { action, field, query } from "pakshi";

import { site } from "./site";

const moment = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "full",
  timeStyle: "short",
  timeZone: "Europe/London",
});

export const openHome = query(async () => {
  const [home, trips] = await Promise.all([
    site.data.home.get(),
    site.data.trips.all({ where: { starts: { gt: site.now() } }, orderBy: { starts: "asc" } }),
  ]);
  return {
    home,
    trips: trips.map(({ id, slug, title, starts }) => ({
      id,
      slug,
      title,
      when: moment.format(starts),
    })),
  };
});

export const openTrip = query({
  input: { slug: field.text() },
  run: async ({ input }) => {
    const trip = await site.data.trips.get(input, { withPrivate: true });
    if (!trip) return notFound();
    const [mine] = await site.data.bookings.all({ where: { tripId: trip.id } });
    return {
      id: trip.id,
      title: trip.title,
      about: trip.about,
      when: moment.format(trip.starts),
      price: trip.price.text,
      left: await site.data.bookings.left({ tripId: trip.id }),
      bookingId: mine?.id ?? null,
      chart: trip.opened ? (trip.chart?.url ?? null) : null,
    };
  },
});

export const book = action({
  signedIn: true,
  input: { tripId: field.text() },
  refusals: {
    full: "The last place has just gone.",
    duplicate: "You are on this trip already.",
    cannot_pay: "You can't pay on this website yet. Please write to us.",
    sign_in: "Sign in, and you go on to pay.",
  },
  run: async ({ input, refuse }) => {
    const trip = await site.data.trips.get({ id: input.tripId });
    if (!trip || trip.starts <= site.now()) return refuse("not_found");
    return site.payments.start({
      title: trip.title,
      price: { trips: trip.id },
      creates: { bookings: { tripId: trip.id } },
      opens: { trips: trip.id },
      returnTo: `/trips/${trip.slug}`,
    });
  },
});

export const cancel = action({
  signedIn: true,
  input: { bookingId: field.text() },
  run: async ({ input }) => {
    await site.payments.refund({ bookings: input.bookingId });
  },
});

export const sendIdea = action({
  signedIn: true,
  input: { text: field.text({ maxLength: 300 }) },
  limit: { times: 5, per: "day" },
  run: async ({ input }) => {
    await site.data.ideas.create(input);
  },
});
```

- **`site` acts for the visitor.** It sees their own records and approved suggestions in moderated lists. **`site.system` acts for the business** and reaches everybody's, so check who is asking before a page returns them. Anybody can call a query and an action with any input, also without your page.
- **`signedIn: true`** sends somebody without an account to sign in first, and gives `run` their `account`. An `<ActionForm>` keeps what they typed, and goes on by itself.
- Read with `get({ id })` or `get({ slug })`, `list({ where, orderBy, limit })` with `items` and `nextCursor`, `await all({ where })` for up to 1,000 matches, `count({ where })`, `sum("price", { by })` and `left({ tripId })`. `select: { title: true }` brings only what a page shows. In `where`, a value means "is equal to", and there are `not`, `in`, `gt`, `gte`, `lt`, `lte`, `contains`, `startsWith`, `has` and `or`.
- Save with `create(values)`, `update(id, changes)`, `delete(id)` and `upsert(key, values)`. Use `for await` for larger reads. Save several changes together with `await site.batch(data => { ... })`. Keep the callback synchronous.
- To explain a refusal, write `return refuse("too_late")` and put `too_late` in `refusals`. Search [errors](node_modules/pakshi/docs/errors.md) for built-in codes.
- **Go to another page** with `return go("/thanks")`. To pay, return what `site.payments.start` gives. `creates` holds the place while they pay, and the record is there once the money is. `opens` gives access to an entry. Pakshi reads the published price when payment starts. With several prices, use `price: { trips: trip.id, field: "adult" }`. `quantity` multiplies the charge. Reserve the corresponding places in `creates`. For a donation, pass `amount` instead.
- **Private fields** come only with `withPrivate: true`, and only where `opened` is `true`. Staff can also give access in Studio, and code with `site.system.access.give`. A whole collection for members is `site.access.has("trips", "all")`.
- **Format dates here, with the time zone of the business,** and use `site.now()`, `site.today()` and `site.at(day, time)` instead of `new Date()`.
- **Keep other code out of a file with queries and actions.** A page can import nothing else from it. Types can stay. What a page needs too goes into a file that uses neither `field` nor `site`, such as `src/shared.ts`.

## Pages

```tsx title="src/routes/index.tsx"
import { createFileRoute, Link } from "@tanstack/react-router";
import { Image, RichText } from "pakshi/react";

import { openHome } from "../trips";

export const Route = createFileRoute("/")({
  loader: () => openHome(),
  component: Home,
});

function Home() {
  const { home, trips } = Route.useLoaderData();
  return (
    <main>
      <h1>{home.headline}</h1>
      {home.photo && <Image image={home.photo} priority />}
      {home.story && <RichText value={home.story} />}
      {home.hours?.map(({ id, day, opens, closes }) => (
        <p key={id}>
          {day}: {opens} to {closes}
        </p>
      ))}
      {trips.map(({ id, slug, title, when }) => (
        <Link key={id} to="/trips/$slug" params={{ slug }}>
          {title}, {when}
        </Link>
      ))}
    </main>
  );
}
```

```tsx title="src/routes/trips.$slug.tsx"
import { createFileRoute } from "@tanstack/react-router";
import { ActionForm, RichText, useAction } from "pakshi/react";

import { book, cancel, openTrip } from "../trips";

export const Route = createFileRoute("/trips/$slug")({
  loader: ({ params }) => openTrip(params),
  component: Trip,
});

function Trip() {
  const { id, title, about, when, price, left, bookingId, chart } = Route.useLoaderData();
  const cancelling = useAction(cancel);
  return (
    <main>
      <h1>{title}</h1>
      <p>
        {when}, {price}, {left} places left
      </p>
      <RichText value={about} />
      {chart && <a href={chart}>The chart for this trip</a>}
      {bookingId ? (
        <button disabled={cancelling.pending} onClick={() => cancelling.run({ bookingId })}>
          Cancel, and get the money back
        </button>
      ) : (
        <ActionForm action={book} values={{ tripId: id }}>
          {(form) => (
            <>
              {form.refused && <p role="alert">{form.refused.message}</p>}
              <button disabled={form.pending}>Book and pay</button>
            </>
          )}
        </ActionForm>
      )}
      {cancelling.refused && <p role="alert">{cancelling.refused.message}</p>}
    </main>
  );
}
```

```tsx title="src/routes/contact.tsx"
import { createFileRoute } from "@tanstack/react-router";
import { Form } from "pakshi/react";

export const Route = createFileRoute("/contact")({
  head: () => ({ meta: [{ title: "Write to us" }] }),
  component: () => (
    <Form to="questions" button={<button>Send</button>} thanks="Thank you. We answer within a day.">
      {(form) => (
        <>
          <label>
            Your name <input {...form.field("name")} /> {form.errors.name}
          </label>
          <label>
            Your email <input {...form.field("email")} /> {form.errors.email}
          </label>
          <label>
            Your question <textarea {...form.field("message")} /> {form.errors.message}
          </label>
        </>
      )}
    </Form>
  ),
});
```

- For a list beside its pages use `journal.index.tsx` and `journal.$slug.tsx`. A parent `journal.tsx` must render `<Outlet />` or it hides the article.
- Put a short required text field first for the default title. For an entry with a `path`, leave the title out of `head`. A route title overrides the title staff write in Studio. Set `head` on other pages as on the contact page.
- `npm run dev` and `npm run check` write `src/routeTree.gen.ts`. Run one of them if TypeScript doesn't know a new page.
- `form.field("note")` gives an input its name, type and limits. `form.errors.note` is what is wrong with it, and what somebody typed stays. `values` is for what nobody types, such as an ID. `thanks` works on `<ActionForm>` too, and `form.done` says that it worked, for a form that stays. Both forms include spam checks.
- Import a stylesheet once, in `src/routes/__root.tsx`: `import css from "../styles.css?url"`, and `head: () => ({ links: [{ rel: "stylesheet", href: css }] })`. For Tailwind, run `npm install tailwindcss @tailwindcss/vite`, and add `tailwindcss()` to `plugins` in `vite.config.ts`. Files in `public/` are served as they are.

## What runs by itself, and buttons for staff

```ts title="src/handlers/bookings.ts"
import { site } from "../site";

site.on("payment.paid", {
  name: "Confirm a booking",
  async run({ payment, created, eventId }) {
    if (payment.source !== "site" || payment.renewal) return;
    for (const { id, tripId } of created.bookings) {
      const trip = await site.system.data.trips.get({ id: tripId });
      if (!trip) continue;
      await site.system.email.send({
        to: payment.buyer.email,
        once: `${eventId}:${id}`,
        subject: `See you on ${trip.title}`,
        text: `Bring a warm jacket. Your booking is here: ${trip.url}`,
      });
    }
  },
});

site.job("remind", {
  cron: "0 9 * * *",
  async run() {
    const from = site.at(site.today({ days: 1 }), "00:00");
    const to = site.at(site.today({ days: 2 }), "00:00");
    const bookings = site.system.data.bookings.all({
      where: { trip: { starts: { gte: from, lt: to } } },
      include: { trip: true, account: true },
    });
    for await (const { id, trip, account } of bookings)
      if (trip && account?.email)
        await site.system.email.send({
          to: account.email,
          subject: `${trip.title} is tomorrow`,
          text: `We leave on time: ${trip.url}`,
          once: `remind:${id}`,
        });
  },
});

site.action("bookings", "cancel", {
  label: "Cancel and give the money back",
  needs: "payments.refund",
  confirm: "Their place goes to someone else.",
  async run({ record }) {
    await site.system.payments.refund({ bookings: record.id });
    return "Cancelled. The money is on its way.";
  },
});
```

There is no visitor here, so only `site.system` works. The `name` of a handler is what staff read when it fails. Built-in events include `content.published`, `form.submitted`, `account.created`, `account.joined`, `account.deleted`, `access.started`, `access.ended`, `payment.paid`, `payment.refunded`, `order.paid`, `order.cancelled` and those of subscriptions. `payment.paid` covers every payment. Its `payment.source` is `"site"`, `"shop"`, `"staff"` or `"extension:<id>"`. A renewal also sends `subscription.renewed` with the same `payment.id`. Count the money in one handler. On `payment.refunded`, `amount` is this refund and `payment.refunded` is the running total. For [shop](node_modules/pakshi/docs/shop.md) payments, `payment.orderId` names the order. Use `eventId` as `once` when a retry could send something twice. No event tells you that code or staff changed a record. Pakshi itself sends sign-in codes, receipts and notices of a refund, so don't write those.

## First texts

A new site is empty. Write one JSON file per entry. Import the folders while `npm run dev` runs.

```json title="texts/trips/lighthouse.json"
{
  "fields": {
    "title": "Round the lighthouse",
    "starts": "2027-05-01T10:00",
    "price": 40,
    "about": "<p>Three hours at sea.</p>"
  }
}
```

```json title="texts/home/home.json"
{
  "fields": {
    "story": "<p>We sail from the old harbour.</p>",
    "hours": [{ "day": "Saturday", "opens": "09:00", "closes": "13:00" }]
  }
}
```

```sh
npx pakshi import trips texts/trips --local --publish
npx pakshi import home texts/home --local --publish
```

A formatted text is HTML, a reference is the name of the other entry's file without `.json`, and a picture is `{ "file": "boat.jpg", "alt": "What it shows" }` beside the JSON. Records come from a CSV file.

## Tests

```ts title="tests/site.test.ts"
import { money } from "pakshi";
import { startTestSite } from "pakshi/testing";
import { afterAll, expect, it } from "vitest";

import { site } from "../src/site";
import { book } from "../src/trips";

const local = await startTestSite(site, { now: "2027-04-20" });
afterAll(() => local.stop());

it("sells the last place once", async () => {
  const { id } = await local.publish("trips", {
    title: "Round the lighthouse",
    starts: site.at("2027-05-01", "10:00"),
    places: 1,
    price: money(40, "GBP"),
    about: "Three hours at sea.",
  });
  const asha = await local.visitor({ email: "asha@example.com" });
  const ravi = await local.visitor({ email: "ravi@example.com" });
  const answer = await asha.run(() => book({ tripId: id }));
  if (!answer.ok || answer.go === null) throw new Error("There is no payment.");
  await local.pay(answer.go);
  expect(await ravi.run(() => book({ tripId: id }))).toMatchObject({ code: "full" });
});
```

Test what would cost the owner money or trust. `local.publish` acts as staff, `await local.submit("questions", { name, email, message })` sends a form, `local.press` presses a button in Studio, `local.advance("3 days")` moves the clock and runs the jobs, and `local.emails()` has what was sent.

## Commands

- `npm run dev` starts the site and Studio, where staff work, and prints both addresses. It also prints each email with its text.
- `npx pakshi sign-in asha@example.com --local` prints a link that signs you in as a visitor, and `npx pakshi run-job remind` runs a job now. Both need `npm run dev`.
- `npm run check` builds the site, runs the tests and checks the types. It must pass before you are done.

## Before launch

Show money with `price.text`. `price.minorUnits` counts pence or paise. A return to the site proves nothing about payment. Check access or handle `payment.paid`.

Try the site and Studio locally. For an authorized launch, follow [the deployment steps](node_modules/pakshi/docs/deploy.md). Local entries stay on your computer.
