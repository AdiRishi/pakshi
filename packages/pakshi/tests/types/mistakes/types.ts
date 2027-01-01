// What the inferred types must be, exactly.
import type { ChangesOf, FileValue, ImageValue, Json, Money, RecordOf } from "pakshi";

import { site as food } from "../sites/foodbank/src/site";
import { site as paper } from "../sites/newspaper/src/site";
import { site as school } from "../sites/school/src/site";

type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const is = <_T extends true>() => {};
/** Uses a value, so that a line can be only about its type. */
const look = <Value>(_value: Value) => {};

type Course = RecordOf<typeof school.data.courses>;
is<Same<Course["cover"], ImageValue | null>>();
is<Same<keyof Course["modules"][number]["lessons"][number], "id" | "title">>();
type Lesson = RecordOf<
  typeof school.data.courses,
  { withPrivate: true }
>["modules"][number]["lessons"][number];
is<Same<Lesson["video"], string>>();
is<Same<Lesson["pdf"], FileValue | null>>();
is<Same<RecordOf<typeof food.system.data.referrals>["status"], string>>();
is<Same<RecordOf<typeof food.system.data.referrals>["needs"], string | null>>();
is<Same<RecordOf<typeof food.system.data.referrals>["accountId"], string>>();
type ReferralChanges = ChangesOf<typeof food.system.data.referrals>;
look<ReferralChanges>({ status: "packed", needs: null });
// @ts-expect-error `status` is always there
look<ReferralChanges>({ status: null });

const article = await paper.data.articles.get(
  { slug: "x" },
  { language: "fr", include: { section: true } },
);
is<Same<NonNullable<NonNullable<typeof article>["section"]>["name"], string>>();
// @ts-expect-error `authors` wasn't asked for
look(article?.authors);

const owned = await food.system.data.referrals.list({ include: { account: true }, limit: 5 });
// Somebody without an account has no address or lacks what a new account must have.
is<Same<NonNullable<(typeof owned.items)[number]["account"]>["school"], string | null>>();
food.on("account.created", {
  name: "Check the invitation",
  run({ account, needsDetails }) {
    is<Same<typeof account.email, string>>();
    if (needsDetails) {
      is<Same<typeof account.school, string | null | undefined>>();
      is<Same<typeof account.tier, string | null | undefined>>();
    } else {
      look(account.tier.trim());
      look(account.school.trim());
    }
  },
});
food.on("account.joined", {
  name: "Welcome the school",
  run: ({ account }) => look(account.school.trim()),
});
school.on("account.created", {
  name: "Check earlier invitations",
  run: ({ needsDetails }) => is<Same<typeof needsDetails, boolean>>(),
});
school.on("access.ended", {
  name: "x",
  run: ({ reason, account }) => {
    is<Same<typeof account.email, string | null>>();
    is<
      Same<typeof reason, "refunded" | "not_renewed" | "payment_failed" | "removed" | "expired">
    >();
  },
});
// An unowned collection doesn't ask for an owner, and `upsert` knows the unique rules.
await food.system.data.lots.create({ name: "Beans", left: 3 });
await food.system.data.lots.upsert({ name: "Beans" }, { left: 3 });
// @ts-expect-error `left` isn't unique
await food.system.data.lots.get({ left: 3 });
// @ts-expect-error `lesson` is only unique together with the account
await school.system.data.finishedLessons.get({ lesson: "x" });
await school.system.data.finishedLessons.get({ accountId: "a", lesson: "x" });
await school.data.finishedLessons.upsert({ lesson: "x" }, { courseId: "c" });

// A filter that is built in parts still works.
const family = Math.random() > 0.5 ? "Okafor" : null;
await food.system.data.referrals.list({
  where: { status: "waiting", ...(family && { family }) },
  limit: 5,
});
// A batch returns what its callback returns.
const newId = await food.system.batch((data) => data.lots.create({ name: "Rice", left: 1 }));
is<Same<typeof newId, string>>();

// Draft 3
import { defineSite, single, field, form, money, records, content } from "pakshi";

import { site as cookery } from "../sites/cookery/src/site";
const hall = defineSite({
  name: "Hall",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  email: { from: "x@example.com" },
  data: {
    rooms: content({
      fields: {
        name: field.text(),
        desks: field.number(),
        price: field.money({ currency: "GBP" }),
      },
    }),
    hires: records({
      fields: {
        roomId: field.reference({ to: "rooms" }),
        day: field.date(),
        people: field.number({ min: 1, default: 1 }),
        status: field.select({ options: ["new", "agreed", "done"], default: "new" }),
        photos: field.list({ fields: { image: field.image(), caption: field.text() } }),
        code: field.text({ staff: "read", optional: true }),
      },
      unique: ["code", ["roomId", "day"]],
      capacity: { max: { roomId: "desks" }, per: ["day"], counts: "people", where: "all" },
    }),
    visits: records({
      fields: { day: field.date(), secret: field.number({ staff: "read" }) },
      staff: "read",
      capacity: { max: 3, per: ["day"] },
    }),
  },
  payments: { currencies: { GBP: "stripe" } },
});
is<
  Same<
    Parameters<typeof hall.system.data.hires.left>[0],
    { readonly roomId: string; readonly day: string }
  >
>();
is<Same<Parameters<typeof hall.system.data.visits.left>[0], { readonly day: string }>>();
records({
  fields: { roomId: field.reference({ to: "rooms", optional: true }) },
  // @ts-expect-error A hire without a room would have no desk limit.
  capacity: { max: { roomId: "desks" } },
});
await hall.system.data.hires.list({
  where: { status: { in: ["new", "agreed"] }, paymentId: null },
  limit: 5,
});
await hall.data.rooms.list({
  where: { price: { lte: money(20, "GBP") } },
  orderBy: { price: "asc" },
  limit: 5,
});
const hire = (await hall.system.data.hires.get({ code: "x" }))!;
await hall.system.data.hires.update(hire.id, {
  photos: hire.photos.map((photo) => ({ ...photo, caption: "New" })),
});
await hall.system.data.hires.upsert({ code: "x" }, { roomId: "r", day: "2027-01-01", photos: [] });
await hall.payments.start({
  title: "Desk",
  amount: money(10, "GBP"),
  returnTo: "/",
  every: "month",
  creates: { hires: { roomId: "r", day: "2027-01-01", photos: [] } },
});
await hall.payments.refund({ hires: hire.id }, { amount: money(3, "GBP"), keep: false });
await hall.payments.refund(
  { hires: hire.id },
  { amount: money(3, "GBP"), keep: true, once: "cold shower" },
);
await hall.payments.refund({ hires: hire.id });
if (hire.paymentId) await hall.payments.refund(hire.paymentId, { keep: true });
await hall.system.payments.start({
  title: "The rest",
  amount: money(3, "GBP"),
  returnTo: "/",
  for: { hires: hire.id },
  once: `rest:${hire.id}`,
});
await hall.system.email.send({
  to: { staff: "hires.read" },
  subject: "A new booking",
  parts: [
    { heading: "The room is booked" },
    { text: hire.day },
    { picture: { url: "https://hall.example/room.jpg", alt: "The main room" } },
    { button: { label: "View bookings", url: hall.url("/bookings") } },
  ],
});
await cookery.data.bookings.get({ classId: "x" });
await cookery.batch((data) => {
  data.bookings.delete("x");
});
await cookery.payments.start({
  title: "Three",
  amount: money(1, "GBP"),
  returnTo: "/",
  opens: { recipes: ["a", "b"] },
  until: new Date(),
});
const court = records({
  fields: { from: field.datetime(), until: field.datetime() },
  capacity: { max: 1, during: ["from", "until"] },
});
const club = defineSite({
  name: "Club",
  timeZone: "Europe/London",
  languages: ["en"],
  email: { from: "x@example.com" },
  data: { court },
});
is<
  Same<
    Parameters<typeof club.system.data.court.left>[0],
    { readonly from: Date; readonly until: Date }
  >
>();

// Draft 5
import { site as bunkhouse } from "../sites/bunkhouse/src/site";
look<number>(await bunkhouse.system.data.lockers.left());
const monthly = Math.random() > 0.5;
await bunkhouse.payments.start({
  title: "Gift",
  amount: money(5, "GBP"),
  returnTo: "/",
  ...(monthly && { every: "month" as const }),
});
const gift = { title: "School donation", amount: money(500, "INR"), returnTo: "/thanks" } as const;
await school.payments.start(gift);
await school.payments.start({ ...gift, every: "month", first: money(100, "INR") });
await school.payments.start({ ...gift, every: "month", times: 3 });
// @ts-expect-error An introductory amount needs a period.
await school.payments.start({ ...gift, first: money(100, "INR") });
// @ts-expect-error Installments need a period.
await school.payments.start({ ...gift, times: 3 });
await bunkhouse.system.payments.start({
  title: "Locker",
  amount: money(8, "GBP"),
  returnTo: "/",
  every: "month",
  for: { lockers: "id" },
});
await bunkhouse.payments.refund({ stays: "id" }, { amount: money(0, "GBP"), keep: false });
is<Same<ReturnType<typeof bunkhouse.at>, Date>>();
bunkhouse.on("payment.paid", {
  name: "x",
  run: ({ payment, created }) => {
    is<Same<NonNullable<typeof payment.for>["stays"], string | undefined>>();
    look(created.stays[0]?.link.url);
  },
});
bunkhouse.on("refund.approved", {
  name: "Record the refund",
  run: ({ amount, payment }) => {
    is<Same<typeof amount, Money<"GBP">>>();
    look(payment.refunded?.text);
  },
});
bunkhouse.on("subscription.renewed", {
  name: "Record the renewal",
  run: ({ subscription, payment }) => {
    look(subscription.for?.lockers);
    look(payment.subscription.paidUntil);
  },
});
const words = ["a", "b"];
await bunkhouse.payments.start({
  title: "Two",
  amount: money(5, "GBP"),
  returnTo: "/",
  creates: { lockers: words.map((name) => ({ name })) },
});

// Draft 6
const [plan] = await bunkhouse.payments.subscriptions();
is<Same<NonNullable<NonNullable<typeof plan>["for"]>["lockers"], string | undefined>>();
await cookery.payments.start({
  title: "Club",
  amount: money(5, "GBP"),
  returnTo: "/",
  every: "year",
  for: { bookings: "id" },
  opens: { recipes: "all" },
});
const paid = await bunkhouse.payments.list({ stays: "id" });
is<Same<(typeof paid)[number]["amount"]["currency"], "GBP">>();
await bunkhouse.payments.refund(paid[0]!.id, {
  amount: money.times(paid[0]!.amount, 0.5),
  once: "late",
});
const listed = defineSite({
  name: "x",
  timeZone: "Europe/London",
  languages: ["en"],
  email: { from: "x@example.com" },
  data: {
    menus: records({
      fields: {
        dishes: field.list({
          fields: { name: field.text(), sold: field.number({ staff: "read", default: 0 }) },
        }),
      },
    }),
  },
});
look(listed);

// Draft 7
const lessons = defineSite({
  name: "x",
  timeZone: "Europe/London",
  languages: ["en"],
  email: { from: "x@example.com" },
  accounts: { join: "anyone" },
  payments: { currencies: { GBP: "stripe", EUR: "stripe" } },
  data: {
    teachers: content({ fields: { name: field.text() } }),
    lessons: records({
      owned: true,
      whenAccountDeleted: "delete",
      unique: ["accountId"],
      fields: {
        teacherId: field.reference({ to: "teachers" }),
        starts: field.datetime(),
        ends: field.datetime(),
      },
      capacity: [
        { max: 1, per: ["teacherId"], during: ["starts", "ends"] },
        { max: 2, during: ["starts", "ends"] },
      ],
    }),
  },
});
is<
  Same<
    Parameters<typeof lessons.system.data.lessons.left>[0],
    { readonly teacherId: string; readonly starts: Date; readonly ends: Date }
  >
>();
await lessons.data.lessons.upsert({}, { teacherId: "a", starts: new Date(), ends: new Date() });
let sum = money(0, "GBP");
for (const { amount, refunded, confirmed, goingBack, disputed } of await lessons.payments.list({
  lessons: "id",
})) {
  look(confirmed.text);
  look(goingBack.text);
  look(disputed.text);
  if (amount.currency === "GBP") sum = money.add(sum, amount);
  if (refunded?.currency === "GBP") sum = money.subtract(sum, refunded);
}
const [running] = await lessons.payments.subscriptions();
if (running?.for && running.opens)
  await lessons.payments.start({
    title: running.title,
    amount: money(60, "GBP"),
    every: "year",
    for: running.for,
    opens: running.opens,
    returnTo: "/",
  });
const [openBill] = await bunkhouse.payments.bills({ stays: "id" });
is<Same<NonNullable<typeof openBill>["url"], string>>();

// Draft 8
const gym = defineSite({
  name: "x",
  timeZone: "Europe/London",
  languages: ["en"],
  email: { from: "x@example.com" },
  accounts: { join: "anyone" },
  data: {
    swims: records({
      fields: {
        lane: field.number(),
        starts: field.datetime(),
        ends: field.datetime(),
        people: field.number(),
      },
      capacity: [
        { max: 1, per: ["lane"], during: ["starts", "ends"] },
        { max: 20, during: ["starts", "ends"], counts: "people" },
      ],
    }),
    profiles: records({
      owned: true,
      whenAccountDeleted: "delete",
      unique: ["accountId"],
      fields: { phone: field.text(), link: field.privateLink({ path: "/p/$token" }) },
    }),
  },
});
is<Same<number, Awaited<ReturnType<typeof gym.system.data.swims.left>>>>();
await gym.data.profiles.get({});
await gym.data.profiles.get({ link: "token" }, { withPrivate: true });
await gym.system.data.profiles.get({ accountId: "a" });

// Draft 10
import { RichText, seoHead } from "pakshi/react";
const piece = (await paper.data.articles.get({ id: "id" }, { language: "en" }))!;
is<Same<typeof piece.url, string>>();
seoHead(piece.seo);
is<Same<typeof piece.opinionBy, string | null>>();
look(
  RichText({
    value: piece.body,
    blocks: { photo: ({ photo }) => photo.url, quote: ({ who }) => who },
  }),
);
look(RichText({ value: (await cookery.data.recipes.get({ id: "id" }))!.ingredients }));

// Draft 11
const physio = records({
  fields: {
    personId: field.reference({ to: "people" }),
    roomId: field.reference({ to: "rooms", optional: true }),
    starts: field.datetime(),
    ends: field.datetime(),
  },
  capacity: [
    { max: 1, per: ["personId"], during: ["starts", "ends"] },
    { max: 1, per: ["roomId"], during: ["starts", "ends"] },
  ],
});
const practice = defineSite({
  name: "Practice",
  timeZone: "Europe/London",
  languages: ["en"],
  data: { people: records({ fields: {} }), rooms: records({ fields: {} }), appointments: physio },
});
const slot = { personId: "person", starts: new Date(), ends: new Date() };
await practice.system.data.appointments.create(slot);
await practice.system.data.appointments.create({ ...slot, roomId: "room" });
const about = defineSite({
  name: "x",
  timeZone: "Europe/London",
  languages: ["en"],
  data: { about: single({ path: "/about", fields: { story: field.richText() } }) },
  search: { about: { story: "both" } },
});
is<Same<Awaited<ReturnType<typeof about.search.find>>[number]["entry"]["url"], string>>();
const koz = defineSite({
  name: "x",
  timeZone: "Indian/Mauritius",
  languages: ["en"],
  email: { from: "x@example.com" },
  payments: { currencies: { MUR: "mips" } },
  shop: { deliverTo: ["MU"], path: "/shop/$slug" },
  data: {
    evenings: content({
      path: "/evenings/$slug",
      fields: {
        film: field.text(),
        slug: field.slug({ from: "film" }),
        format: field.select({ options: ["In the hall", "Online"] }),
        starts: field.datetime(),
        ends: field.datetime(),
      },
      capacity: { max: 1, during: ["starts", "ends"], where: { format: "In the hall" } },
    }),
    talks: content({
      path: "/talks/$slug",
      fields: {
        title: field.text(),
        slug: field.slug({ from: "title" }),
        video: field.file({ private: true }),
        words: field.transcript({ from: "video", private: true }),
      },
    }),
    links: content({ fields: { url: field.text({ format: "url" }) } }),
    suppliers: records({ fields: { url: field.text({ format: "url" }) } }),
    enquiries: form({ fields: { message: field.text() }, notify: "staff" }),
  },
  search: { talks: { title: "both", words: "fullText" }, evenings: { film: "both" } },
});
is<
  Same<Parameters<typeof koz.data.evenings.left>[0], { readonly starts: Date; readonly ends: Date }>
>();
for (const found of await koz.search.find("shoes", { mode: "hybrid" })) {
  if (found.collection === "talks") is<Same<typeof found.passage.text, string | null>>();
  else is<Same<typeof found.passage.text, string>>();
}
is<Same<NonNullable<Awaited<ReturnType<typeof koz.shop.products.get>>>["url"], string>>();
look((await koz.system.data.talks.get({ id: "id" }, { withPrivate: true }))!.words?.lines);
const talk = (await koz.data.talks.get({ id: "id" }, { withPrivate: true }))!;
if (talk.opened) look(talk.words?.lines);
look((await koz.data.links.get({ id: "id" }))!.url);
is<Same<RecordOf<typeof koz.system.data.suppliers>["url"], string>>();

// Only what is translated needs a language.
const wedding = defineSite({
  name: "x",
  timeZone: "Europe/Warsaw",
  languages: ["en", "pl"],
  data: {
    details: single({ fields: { replyUntil: field.date() } }),
    home: single({
      fields: {
        title: field.text({ translated: true, default: { en: "Welcome", pl: "Witamy" } }),
      },
    }),
  },
});
is<Same<Awaited<ReturnType<typeof wedding.data.details.get>>["replyUntil"], string | null>>();
look(await wedding.data.details.get());
is<Same<RecordOf<typeof wedding.data.home>["title"], string>>();
look(await wedding.data.home.get());

// A rule with a name can be asked about alone, with its own fields only.
const reception = defineSite({
  name: "x",
  timeZone: "Europe/Warsaw",
  languages: ["en"],
  email: { from: "x@example.com" },
  accounts: { join: "anyone" },
  data: {
    tables: content({ fields: { name: field.text(), seats: field.number() } }),
    guests: records({
      fields: {
        tableId: field.reference({ to: "tables", optional: true }),
        byBus: field.boolean(),
        bags: field.number(),
      },
      capacity: [
        { name: "barn", max: 120 },
        { name: "bus", max: 48, where: { byBus: true }, counts: "bags" },
        { name: "tables", max: 10, per: ["tableId"] },
      ],
    }),
    free: records({
      owned: true,
      whenAccountDeleted: "delete",
      fields: { month: field.text() },
      capacity: { max: 2, per: ["accountId", "month"] },
    }),
  },
});
is<Same<Awaited<ReturnType<typeof reception.system.data.guests.left>>, number>>();
look(await reception.system.data.guests.left("bus"));
look(await reception.system.data.guests.left("tables", { tableId: "x" }));
look(await reception.system.data.guests.left({ tableId: "x" }));
look(await reception.system.data.free.left({ accountId: "a", month: "2027-01" }));

// A time of day compares like a date, and two of them are a period.
const weekly = defineSite({
  name: "x",
  timeZone: "Europe/London",
  languages: ["en"],
  data: {
    classes: records({
      fields: {
        weekday: field.select({ options: ["Tuesday", "Thursday"] }),
        starts: field.time({ default: "09:00" }),
        ends: field.time(),
      },
      capacity: { max: 1, per: ["weekday"], during: ["starts", "ends"], where: "all" },
    }),
  },
});
await weekly.system.data.classes.create({ weekday: "Tuesday", ends: "10:30" });
const evening = await weekly.system.data.classes.list({
  where: { starts: { gte: "18:00" } },
  limit: 5,
});
look(evening.items.map(({ starts }) => weekly.at("2027-06-01", starts)));

// A block with a label for staff has the same type as one without.
const magazine = defineSite({
  name: "x",
  timeZone: "Indian/Mauritius",
  languages: ["fr"],
  data: {
    stories: content({
      fields: {
        body: field.richText({
          blocks: {
            quote: {
              label: "Citation",
              fields: { words: field.text(), who: field.text({ optional: true }) },
            },
            film: { label: field.text(), url: field.text() },
          },
        }),
        parts: field.blocks({
          types: {
            fact: { label: "Fait", fields: { text: field.text() } },
            photo: { image: field.image() },
          },
        }),
      },
    }),
  },
});
const tale = (await magazine.data.stories.get({ id: "id" }))!;
is<Same<Extract<keyof typeof tale.body, "document">, never>>();
look(
  RichText({
    value: tale.body,
    blocks: {
      quote: (quote) => {
        is<
          Same<
            typeof quote,
            { readonly id: string; readonly words: string; readonly who: string | null }
          >
        >();
        return quote.who ?? quote.words;
      },
      film: (film) => {
        is<
          Same<typeof film, { readonly id: string; readonly label: string; readonly url: string }>
        >();
        return film.label + film.url;
      },
    },
  }),
);
look(tale.parts.map((part) => (part.type === "fact" ? part.text : part.image.url)));

// A cart speaks one language, which a site with several names each time.
const boutique = defineSite({
  name: "x",
  timeZone: "Europe/Paris",
  languages: ["en", "fr"],
  email: { from: "x@example.com" },
  payments: { currencies: { EUR: "stripe" } },
  shop: { deliverTo: ["FR"] },
  data: {},
}).shop;
await boutique.cart.add("id", 1, { language: "fr", note: "Joyeux anniversaire" });
await boutique.cart.applyCode("x", { language: "fr" });
await boutique.checkout.start({ language: "fr" });
await koz.shop.cart.add("id", 1, { note: "Happy birthday" });
for (const { slug } of await koz.shop.categories())
  await koz.shop.products.list({ category: slug, limit: 5 });

// A price is written with an amount for each currency, read as one amount, and sorts by it.
const priced = defineSite({
  name: "x",
  timeZone: "Asia/Kolkata",
  languages: ["en"],
  email: { from: "x@example.com" },
  payments: { currencies: { INR: "razorpay", GBP: "stripe" } },
  data: {
    courses: records({
      fields: {
        name: field.text(),
        price: field.price({ currencies: ["INR", "GBP"] }),
        paid: field.money({ currency: ["INR", "GBP"], optional: true }),
      },
    }),
  },
});
const classes = priced.system.data.courses;
const course = await classes.create({
  name: "Raga",
  price: { INR: money(4999, "INR"), GBP: money(49, "GBP") },
  paid: money(49, "GBP"),
});
is<Same<(typeof course)["price"]["currency"], "INR" | "GBP">>();
is<Same<NonNullable<(typeof course)["paid"]>["currency"], "INR" | "GBP">>();
await classes.list({ currency: "GBP", orderBy: { price: "asc" }, limit: 5 });
is<Same<ReturnType<typeof money.zero<"GBP">>["currency"], "GBP">>();
look(money.add(money.zero("GBP"), money(25, "GBP")).minorUnits + 1);

// A field that names a person brings their name to a page, and all about them to the business.
const kitchen = defineSite({
  name: "x",
  timeZone: "Asia/Kolkata",
  languages: ["en"],
  email: { from: "x@example.com" },
  accounts: { join: "anyone" },
  data: {
    meals: records({
      owned: true,
      whenAccountDeleted: "delete",
      fields: { dish: field.text(), cookId: field.account() },
    }),
  },
});
const meal = (await kitchen.data.meals.get({ id: "id" }, { include: { cook: true } }))!;
is<Same<typeof meal.cook, { readonly id: string; readonly name: string | null } | null>>();
await kitchen.data.meals.list({ where: { cookId: meal.cookId }, limit: 5 });
const { meals } = kitchen.system.data;
const served = (await meals.get({ id: "id" }, { include: { cook: true, account: true } }))!;
look<string | null | undefined>(served.cook?.email ?? served.account?.email);

// Amounts add up when both can only be in one currency, or once the code has looked.
look(money.add(money(1, "GBP"), money(2, "GBP"), money(3, "GBP")));
const some = (await classes.list({ currency: "GBP", limit: 1 })).items[0]!;
if (some.price.currency === "GBP") look(money.subtract(some.price, money(1, "GBP")));
const sumOf = <C extends "INR" | "GBP">(first: Money<C>, second: Money<C>) =>
  money.add(first, second);
const total = sumOf(money(1, "GBP"), money(2, "GBP"));
is<Same<typeof total.currency, "GBP">>();
// A part of an amount stays in its currency.
const twelfth = money.ratio(money(1, "GBP"), 1, 12);
is<Same<typeof twelfth.currency, "GBP">>();
const reduced = money.times(money(1, "GBP"), "0.9");
is<Same<typeof reduced.currency, "GBP">>();

// A price that staff fill in for a button has every amount, and goes into a record like that.
priced.action("courses", "reprice", {
  label: "Change the price",
  needs: "courses.edit",
  input: { price: field.price({ currencies: ["INR", "GBP"] }) },
  run: async ({ record, input: { price } }) => {
    await classes.update(record.id, { price });
    return `It costs ${price.GBP.text} now.`;
  },
});

// A group reads as one object, an address has its lines, and JSON needs a check before use.
const shops = defineSite({
  name: "x",
  timeZone: "Asia/Kolkata",
  languages: ["en"],
  email: { from: "x@example.com" },
  data: {
    shops: records({
      fields: {
        hours: field.group({
          fields: { id: field.text(), opens: field.time(), code: field.text({ private: true }) },
        }),
        address: field.address({ optional: true }),
        answer: field.json<readonly { score: number }[]>(),
      },
      staff: "read",
    }),
  },
}).system.data.shops;
const shop = await shops.create({
  hours: { id: "main", opens: "09:00", code: "1234" },
  answer: [{ score: 3 }],
});
is<Same<typeof shop.hours, { readonly id: string; readonly opens: string }>>();
is<Same<NonNullable<typeof shop.address>["lines"], readonly string[]>>();
is<Same<typeof shop.answer, Json>>();
// @ts-expect-error An unchecked value cannot be written back as a list of scores.
await shops.update(shop, { answer: shop.answer });
await shops.update(shop.id, { address: shop.address, hours: { ...shop.hours, code: "5678" } });

// What another service answers often has something that can be missing.
declare const answerId: string & { brand: "answer" };
const answers = defineSite({
  name: "x",
  timeZone: "Asia/Kolkata",
  languages: ["en"],
  data: {
    answers: records({
      staff: "read",
      fields: {
        any: field.json(),
        said: field.json<{
          id: string & { brand: "answer" };
          text: string;
          note?: string;
          tags?: readonly string[];
        }>(),
        table: field.json<number[][]>(),
      },
    }),
  },
}).system.data.answers;
const said = await answers.create({
  any: { a: [1, null] },
  said: { id: answerId, text: "Yes" },
  table: [[1, 2]],
});
is<Same<typeof said.said, Json>>();
is<Same<typeof said.table, Json>>();
type Reply = NonNullable<ChangesOf<typeof answers>["said"]>;
is<Same<Reply["note"], string | undefined>>();
// @ts-expect-error The JSON type argument still checks the element type.
await answers.update(said.id, { table: [["two"]] });

// A text in a list can be translated.
const home = defineSite({
  name: "x",
  timeZone: "Europe/Paris",
  languages: ["fr", "en"],
  data: {
    home: single({
      path: "/$language",
      fields: {
        sections: field.blocks({
          types: { hero: { heading: field.text({ translated: true }), year: field.number() } },
        }),
        links: field.list({ translated: true, fields: { label: field.text() } }),
      },
    }),
  },
}).system.data;
const [section] = (await home.home.get()).sections ?? [];
is<Same<NonNullable<typeof section>["heading"], string>>();
// A menu that staff arrange
const guide = defineSite({
  name: "Guide",
  timeZone: "Europe/London",
  languages: ["en", "fr"],
  data: { about: single({ path: "/$language/about", fields: { story: field.text() } }) },
  menus: {
    main: {
      label: "Main menu",
      default: [
        {
          page: "about",
          items: [{ path: "/$language/team", label: { en: "Team", fr: "Équipe" } }],
        },
        { label: "More", items: [{ page: "about" }] },
      ],
    },
    footer: { label: "Footer" },
  },
});
const [entry] = await guide.menus.get("main", { language: "fr" });
is<Same<NonNullable<typeof entry>["url"], string | null>>();
is<Same<NonNullable<typeof entry>["items"][number]["url"], string>>();

// A filter follows a reference, and one line of several can be enough
await paper.data.articles.list({
  language: "en",
  where: {
    section: { name: { startsWith: "Cul" } },
    or: [{ title: { contains: "sea" } }, { authors: { name: "Asha" } }],
  },
  limit: 5,
});
// What a page passes, and what it gets back
import { notFound } from "@tanstack/react-router";
import { action, type Answer, go, query } from "pakshi";
import { ActionForm, useAction } from "pakshi/react";
const oneCourse = query({
  input: { slug: field.text(), page: field.number({ optional: true }) },
  run: async ({ input }) => (await school.data.courses.get({ slug: input.slug })) ?? notFound(),
});
is<
  Same<Parameters<typeof oneCourse>[0], { readonly slug: string; readonly page?: number | null }>
>();
is<Same<Awaited<ReturnType<typeof oneCourse>>["title"], string>>();
declare const needsSignIn: boolean;
const contact = query({
  signedIn: needsSignIn,
  run: ({ account }) => {
    // @ts-expect-error The query can run without an account.
    look(account.email);
    return account?.email;
  },
});
is<Same<Awaited<ReturnType<typeof contact>>, string | undefined>>();
// `all()` only reads once somebody waits for it.
const allCourses = query(() => school.data.courses.all());
is<Same<Awaited<ReturnType<typeof allCourses>>[number]["title"], string>>();
const book = action({
  input: { photo: field.image({ optional: true }), home: field.address() },
  refusals: { too_late: "Booking closes the day before." },
  run: ({ input, refuse }) => {
    is<Same<typeof input.photo, File | null>>();
    if (input.home.city === "") return refuse("too_late");
    return input.photo ? { bytes: input.photo.size } : go("/thanks");
  },
});
const homeAddress = { line1: "1 High Street", city: "Leeds", country: "GB" };
const booked = await book({ home: homeAddress });
look<Answer<unknown, string>>(booked);
if (!booked.ok) {
  if (booked.code === "too_late") look(booked.message);
  // @ts-expect-error This action does not declare this refusal.
  if (booked.code === "too_early") look(booked.message);
} else {
  // @ts-expect-error A redirect has no upload receipt.
  look(booked.value.bytes);
  if (booked.go === null) look<number>(booked.value.bytes);
  else {
    look<string>(booked.go);
    look<undefined>(booked.value);
  }
}
const booking = useAction(book);
is<Same<typeof booking.value, { bytes: number } | undefined>>();
is<Same<Awaited<ReturnType<typeof booking.run>>, typeof booked>>();
look(
  ActionForm({
    action: book,
    values: { home: homeAddress },
    children: (form) =>
      form.refused?.code === "too_late" ? form.refused.message : form.errors.photo,
  }),
);

const receipt = await action(() => ({ bytes: 42 }))();
if (receipt.ok) {
  look<number>(receipt.value.bytes);
  look<null>(receipt.go);
}
const leave = useAction(action(async () => go("/thanks")));
is<Same<typeof leave.value, undefined>>();
const left = await leave.run();
if (left.ok) {
  look<string>(left.go);
  look<undefined>(left.value);
}
const stopped = await action(({ refuse }) => refuse("not_found"))();
look<false>(stopped.ok);
// What another service sends is `any`, and an answer with it keeps its type.
const weather = query(async () => {
  const today: { degrees: number } = await (await fetch("https://weather.example")).json();
  const all = JSON.parse("{}");
  return { degrees: today.degrees, all, rows: [Object.fromEntries([["at", all]])] };
});
is<Same<Awaited<ReturnType<typeof weather>>["degrees"], number>>();
