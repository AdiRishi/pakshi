// Every mistake here must fail to compile. Those that need an extension are in `packages/pakshi-module`.
import {
  action,
  content,
  defineSite,
  field,
  form,
  go,
  markdown,
  money,
  query,
  records,
  refused,
  single,
  type RichTextValue,
} from "pakshi";

import { site as cinema } from "../sites/cinema/src/site";
import { site as clinic } from "../sites/clinic/src/site";
import { site as food } from "../sites/foodbank/src/site";
import { site as paper } from "../sites/newspaper/src/site";
import { site as school } from "../sites/school/src/site";
import { site as store } from "../sites/shop/src/site";
import { site as wedding } from "../sites/wedding/src/site";

/** Uses a value, so that a line can be only about its type. */
const look = <Value>(_value: Value) => {};
const maybe = ["id"].at(0);
const basics = {
  name: "x",
  timeZone: "Europe/London",
  languages: ["en"],
  email: { from: "x@example.com" },
} as const;

// 1. Code writes content
// @ts-expect-error
school.system.data.courses.create({ title: "Raag Yaman" });
// 2. Code changes content
// @ts-expect-error
school.system.data.courses.update("id", { title: "Raag Yaman" });
// 3. A private field without asking for it
// @ts-expect-error
look((await school.system.data.courses.get({ id: "id" }))!.modules[0]!.lessons[0]!.video);
// 4. No check for null
// @ts-expect-error
look((await school.system.data.courses.get({ id: "id" })).title);
// 5. A bare number as a price
// @ts-expect-error
await school.payments.start({ title: "Course", amount: 4999, returnTo: "/" });
// 6. Access to a collection that doesn't exist
// @ts-expect-error
await school.access.has("course", "id");
// 7. A feature that is off
// @ts-expect-error
await school.shop.checkout.start();
// 8. An event of a feature that is off
// @ts-expect-error
school.on("order.paid", { name: "x", run: () => {} });
// 9. Records without an owner, for the visitor
// @ts-expect-error
await food.data.lots.list({ limit: 5 });
// 10. No owner for an owned record
// @ts-expect-error
await food.system.data.referrals.create({ family: "Okafor", people: 4 });
// 11. A language that the site doesn't have
// @ts-expect-error
await paper.data.articles.list({ language: "de", limit: 10 });
// 12. A reference by its short name
// @ts-expect-error
await paper.data.articles.list({ language: "en", where: { section: "id" }, limit: 5 });
// 13. A read inside a batch
await food.system.batch((data) => {
  // @ts-expect-error
  data.lots.get({ id: "id" });
});
// 14. An async batch
// @ts-expect-error
await food.system.batch(async (data) => {
  data.lots.delete("id");
});
// 15. An option of a select that doesn't exist
// @ts-expect-error
await food.system.data.referrals.list({ where: { status: "done" }, limit: 5 });
// 16. A typo in an option
// @ts-expect-error
field.text({ optonal: true });
// 17. A typo in a feature
// @ts-expect-error
defineSite({ ...basics, data: {}, acounts: { join: "anyone" } });
// 18. A shop without payments
// @ts-expect-error
defineSite({ ...basics, data: {}, shop: { deliverTo: ["GB"] } });
// 19. A reference to a missing collection
defineSite({
  ...basics,
  // @ts-expect-error
  data: { books: records({ fields: { authorId: field.reference({ to: "authors" }) } }) },
});
// 20. A reference that isn't called ...Id
defineSite({
  ...basics,
  data: {
    authors: content({ fields: { name: field.text() } }),
    // @ts-expect-error
    books: records({ fields: { author: field.reference({ to: "authors" }) } }),
  },
});
// 21. A typo in a unique rule
// @ts-expect-error
records({ fields: { email: field.text() }, unique: ["emial"] });
// 22. An unknown code
// @ts-expect-error
refused(new Error(), "conflict");
// 24. A field that a report doesn't have
school.report("x", {
  label: "X",
  needs: "any staff",
  columns: { name: field.text() },
  // @ts-expect-error
  rows: () => [{ nam: "Asha" }],
});
// 25. Several fields forgotten
// @ts-expect-error
await wedding.system.data.households.create({ name: "The Mehtas" });
// 26. Increment, as in Prisma
// @ts-expect-error
await food.system.data.lots.update("id", { left: { increment: 1 } });
// 27. An unknown thing to include
// @ts-expect-error
await paper.data.articles.get({ id: "id" }, { language: "en", include: { writer: true } });
// 28. A single has no list
// @ts-expect-error
await wedding.data.wedding.list();
// 31. A filter with a value that may be missing
// @ts-expect-error
await food.system.data.referrals.list({ where: { accountId: maybe }, limit: 5 });
// 32. A typo in a filter, beside a good one
// @ts-expect-error
await food.system.data.referrals.list({ where: { status: "waiting", famly: "x" }, limit: 5 });
// 33. A condition with a value that may be missing
await food.system.data.referrals.update(
  "id",
  { family: "x" },
  // @ts-expect-error
  { if: { version: maybe } },
);
// 34. A price in a currency that the site doesn't collect
// @ts-expect-error
await school.payments.start({ title: "Course", amount: money(20, "GBP"), returnTo: "/" });
// 35. An event that doesn't exist
// @ts-expect-error
school.on("payment.payed", { name: "x", run: () => {} });
// 36. `refused` without a code
// @ts-expect-error
refused(new Error());
// 29. A typo in the options of a feature
// @ts-expect-error
defineSite({ ...basics, data: {}, accounts: { join: "anyone", signinPage: "/in" } });
// 30. A payment that nobody collects
// @ts-expect-error
defineSite({ ...basics, data: {}, payments: { currencies: { GBP: "paypal" } } });
look(single);
const twoLanguages = { ...basics, languages: ["en", "pl"] } as const;

// 37 to 45: new in draft 2
import { site as cookery } from "../sites/cookery/src/site";
const classFields = { title: field.text(), places: field.number() };
// 37. A capacity that names a missing field
defineSite({
  ...basics,
  data: {
    classes: content({ fields: classFields }),
    // @ts-expect-error
    bookings: records({
      fields: { classId: field.reference({ to: "classes" }) },
      capacity: { max: { classId: "seats" } },
    }),
  },
});
// 38. A capacity that isn't a number
defineSite({
  ...basics,
  data: {
    classes: content({ fields: classFields }),
    // @ts-expect-error
    bookings: records({
      fields: { classId: field.reference({ to: "classes" }) },
      capacity: { max: { classId: "title" } },
    }),
  },
});
// 39. A capacity on something that isn't a reference
// @ts-expect-error
records({ fields: { name: field.text() }, capacity: { max: { name: "places" } } });
// 40. Changing content in a batch
await cookery.system.batch((data) => {
  // @ts-expect-error
  data.classes.update("id", { places: { add: -1 } });
});
// 41. `left` without a capacity
// @ts-expect-error
food.system.data.lots.left({ classId: "id" });
// 42. A payment that creates content
await cookery.payments.start({
  title: "x",
  amount: money(1, "GBP"),
  returnTo: "/",
  // @ts-expect-error
  creates: { classes: { title: "x" } },
});
// 43. A payment that creates a record with a field missing
await cookery.payments.start({
  title: "x",
  amount: money(1, "GBP"),
  returnTo: "/",
  // @ts-expect-error
  creates: { bookings: {} },
});
// 44. A payment that creates nothing
// @ts-expect-error
await cookery.payments.start({ title: "x", amount: money(1, "GBP"), returnTo: "/", creates: {} });
// 45. An event for an unpaid payment
// @ts-expect-error
cookery.on("payment.failed", { name: "x", run: () => {} });

// 46 to 59: new in draft 3
const plain = { ...basics, payments: { currencies: { GBP: "stripe" } } } as const;
// 46. A read-only field that nobody can fill in
defineSite({
  ...basics,
  // @ts-expect-error
  data: { classes: records({ fields: { left: field.number({ staff: "read" }) } }) },
});
// 47. A read-only field on content
defineSite({
  ...basics,
  // @ts-expect-error
  data: { articles: content({ fields: { views: field.number({ staff: "read", default: 0 }) } }) },
});
// 48. `owned` without accounts
defineSite({
  ...basics,
  data: {
    // @ts-expect-error
    notes: records({ owned: true, whenAccountDeleted: "delete", fields: { text: field.text() } }),
  },
});
// 49. Clearing a required reference
// @ts-expect-error
field.reference({ to: "classes", whenDeleted: "clear" });
// 50. A capacity that names two references
records({
  fields: { aId: field.reference({ to: "a" }), bId: field.reference({ to: "b" }) },
  // @ts-expect-error
  capacity: { max: { aId: "n", bId: "n" } },
});
// 51. Counting something that isn't a number
records({
  fields: { day: field.date(), name: field.text() },
  // @ts-expect-error
  capacity: { max: 3, per: ["day"], counts: "name" },
});
// 52. A capacity for each of a missing field
// @ts-expect-error
records({ fields: { day: field.date() }, capacity: { max: 3, per: ["dat"] } });
// 53. A capacity from a number that may be empty
defineSite({
  ...basics,
  data: {
    classes: content({ fields: { places: field.number({ optional: true }) } }),
    // @ts-expect-error
    bookings: records({
      fields: { classId: field.reference({ to: "classes" }) },
      capacity: { max: { classId: "places" } },
    }),
  },
});
// 54. Asking what is left without the day
const hostel = defineSite({
  ...plain,
  data: {
    dorms: content({ fields: { beds: field.number() } }),
    stays: records({
      fields: {
        dormId: field.reference({ to: "dorms" }),
        night: field.date(),
        people: field.number({ min: 1 }),
      },
      unique: ["night", ["dormId", "night"]],
      capacity: { max: { dormId: "beds" }, per: ["night"], counts: "people" },
    }),
  },
});
// @ts-expect-error
await hostel.system.data.stays.left({ dormId: "x" });
// 55. A part of the money back in another currency
// @ts-expect-error
await cookery.payments.refund("id", { amount: money(1, "INR"), once: "x" });
// 56. A part of the money back without `once`
// @ts-expect-error
await cookery.payments.refund("id", { amount: money(1, "GBP") });
// 57. Upsert by one rule, without the fields of the other
// @ts-expect-error
await hostel.system.data.stays.upsert({ night: "2027-01-01" }, { people: 2 });
// 58. Upsert of an owned record without its owner
// @ts-expect-error
await cookery.system.data.bookings.upsert({ classId: "x" }, {});
// 60 to 65: new in draft 4
// 60. A period from a date to a time
records({
  fields: { from: field.date(), until: field.datetime() },
  // @ts-expect-error
  capacity: { max: 1, during: ["from", "until"] },
});
// 61. A period that may be empty
records({
  fields: { from: field.date(), until: field.date({ optional: true }) },
  // @ts-expect-error
  capacity: { max: 1, during: ["from", "until"] },
});
// 62. A name that Pakshi uses
defineSite({
  ...basics,
  // @ts-expect-error
  data: { stays: records({ fields: { paymentId: field.text({ optional: true }) } }) },
});
// 63. A refund of nothing
// @ts-expect-error
await cookery.payments.refund({});
// 64. A payment for content
await cookery.payments.start({
  title: "x",
  amount: money(1, "GBP"),
  returnTo: "/",
  // @ts-expect-error
  for: { classes: "x" },
});
// 65. A whole refund that says `once`
// @ts-expect-error
await cookery.payments.refund("id", { once: "x" });

// 66 to 84: new in draft 5
// 66. A misspelled option of capacity
records({
  fields: { day: field.date(), dogs: field.number() },
  // @ts-expect-error
  capacity: { max: 3, per: ["day"], count: "dogs" },
});
// 67. Counting a number that may be empty
records({
  fields: { day: field.date(), dogs: field.number({ optional: true }) },
  // @ts-expect-error
  capacity: { max: 3, per: ["day"], counts: "dogs" },
});
// 68. A capacity without a number
// @ts-expect-error
records({ fields: { day: field.date() }, capacity: { max: {} } });
// 69. A capacity for each of a day that may be empty
// @ts-expect-error
records({ fields: { day: field.date({ optional: true }) }, capacity: { max: 3, per: ["day"] } });
// 70. Giving back a part and saying `keep`
// @ts-expect-error
await cookery.payments.refund("id", { keep: true, amount: money(5, "GBP") });
// 71. Giving back a part of a booking without saying whether they still come
// @ts-expect-error
await cookery.payments.refund({ bookings: "id" }, { amount: money(20, "GBP") });
// 72. A bill that creates something else
await cookery.payments.start({
  title: "x",
  amount: money(1, "GBP"),
  returnTo: "/",
  for: { bookings: "x" },
  // @ts-expect-error
  creates: { bookings: { classId: "x" } },
});
// 73. A renewing payment that ends
// @ts-expect-error
await cookery.payments.start({
  title: "x",
  amount: money(1, "GBP"),
  returnTo: "/",
  every: "year",
  opens: { recipes: "all" },
  until: new Date(),
});
// 74. A renewing payment for a list
// @ts-expect-error
await cookery.payments.start({
  title: "x",
  amount: money(1, "GBP"),
  returnTo: "/",
  every: "year",
  creates: { bookings: [{ classId: "x" }] },
});
// 75. `once` without a record
// @ts-expect-error
await cookery.payments.start({
  title: "x",
  amount: money(1, "GBP"),
  returnTo: "/",
  opens: { recipes: "all" },
  once: "x",
});
// 76. A typo in the record that was paid for
cookery.on("payment.paid", {
  name: "x",
  run: ({ payment }) => {
    // @ts-expect-error
    look(payment.for?.booking);
  },
});
// 77. Looking up by an empty value
// @ts-expect-error
await cookery.system.data.bookings.get({ accountId: undefined, classId: "x" });
// 78. Someone else's records in a page
// @ts-expect-error
await cookery.data.bookings.list({ where: { accountId: "x" }, limit: 5 });
// 79. A private link without asking for it
// @ts-expect-error
look((await wedding.system.data.households.get({ id: "id" }))!.invitation);
// 80. Access to a page that always exists
// @ts-expect-error
await cookery.access.has("home", "id");
// 81. A name that accounts already have
// @ts-expect-error
defineSite({ ...basics, data: {}, accounts: { join: "anyone", fields: { email: field.text() } } });
// 82. A read-only field in a list, which staff can't fill in
defineSite({
  ...basics,
  data: {
    menus: records({
      // @ts-expect-error
      fields: { dishes: field.list({ fields: { sold: field.number({ staff: "read" }) } }) },
    }),
  },
});
import { site as bunkhouse } from "../sites/bunkhouse/src/site";
const tidy = { title: "x", amount: money(1, "GBP"), returnTo: "/" } as const;
// 85 to 100: new in draft 6
// 85. A bill without a name
// @ts-expect-error
await bunkhouse.system.payments.start({ ...tidy, for: { stays: "id" } });
// 86. A subscription with a name
// @ts-expect-error
await bunkhouse.system.payments.start({
  ...tidy,
  for: { lockers: "id" },
  every: "month",
  once: "locker",
});
// 87. A subscription for a record that also creates one
await bunkhouse.system.payments.start({
  ...tidy,
  for: { lockers: "id" },
  every: "month",
  // @ts-expect-error
  creates: { lockers: { name: "x" } },
});
// 88. An end without access
// @ts-expect-error
await bunkhouse.payments.start({ ...tidy, until: new Date() });
// 89. A refund of a payment or a record, whichever there is
await bunkhouse.payments.refund(Math.random() ? "id" : { stays: "id" }, {
  // @ts-expect-error
  amount: money(5, "GBP"),
  once: "x",
});
// 90. Counting by halves
records({
  fields: { day: field.date(), hours: field.number({ decimals: 1 }) },
  // @ts-expect-error
  capacity: { max: 8, per: ["day"], counts: "hours" },
});
// 91. A capacity for each of a list
records({
  fields: { fitterIds: field.reference({ to: "fitters", many: true }) },
  // @ts-expect-error
  capacity: { max: 1, per: ["fitterIds"] },
});
// 92. No two lists alike
// @ts-expect-error
records({ fields: { tags: field.select({ options: ["a", "b"], many: true }) }, unique: ["tags"] });
// 93. A period between one field and itself
// @ts-expect-error
records({ fields: { day: field.date() }, capacity: { max: 1, during: ["day", "day"] } });
// 94. Making a record by its private link
// @ts-expect-error
await bunkhouse.system.data.stays.upsert({ link: "token" }, { name: "x" });
// 95. A read-only list on content
defineSite({
  ...basics,
  data: {
    pages: content({
      // @ts-expect-error
      fields: { tags: field.list({ staff: "read", fields: { name: field.text() } }) },
    }),
  },
});
// 96. A read-only field in a block
defineSite({
  ...basics,
  data: {
    pages: content({
      fields: {
        // @ts-expect-error
        body: field.blocks({ types: { hero: { views: field.number({ staff: "read" }) } } }),
      },
    }),
  },
});
// 97. A block with a field called `type`
defineSite({
  ...basics,
  data: {
    pages: content({
      // @ts-expect-error
      fields: { body: field.blocks({ types: { banner: { type: field.number() } } }) },
    }),
  },
});
// 99. A buyer who may be somebody else
// @ts-expect-error
look((await bunkhouse.payments.list({ stays: "id" })).map(({ buyer }) => buyer.email));
// 100. A renewing payment for content
// @ts-expect-error
await bunkhouse.system.payments.start({ ...tidy, every: "month", for: { dorms: "id" } });

// 101 to 110: new in draft 7
const slots = {
  teacherId: field.reference({ to: "teachers" }),
  starts: field.datetime(),
  ends: field.datetime(),
};
// 101. A mistake in the second of two capacities
records({
  fields: slots,
  capacity: [
    { max: 1, per: ["teacherId"], during: ["starts", "ends"] },
    // @ts-expect-error
    { max: 2, during: ["start", "ends"] },
  ],
});
// 102. A second capacity from a missing field
defineSite({
  ...basics,
  data: {
    teachers: content({ fields: { name: field.text() } }),
    // @ts-expect-error
    lessons: records({
      fields: slots,
      capacity: [{ max: 2, during: ["starts", "ends"] }, { max: { teacherId: "places" } }],
    }),
  },
});
// 103. Access for a box that may be ticked
// @ts-expect-error
await cookery.payments.start({
  ...tidy,
  opens: { recipes: "all" },
  ...(Math.random() > 0.5 && { every: "year" as const }),
});
// 104. A place for a box that may be ticked
// @ts-expect-error
await bunkhouse.payments.start({
  ...tidy,
  creates: { lockers: { name: "x" } },
  ...(Math.random() > 0.5 && { every: "month" as const }),
});
// 105. The notes of somebody else's payment
(await bunkhouse.payments.list({ stays: "id" }))
  .filter(({ buyer }) => !buyer)
  // @ts-expect-error
  .map((payment) => payment.metadata);
const permits = defineSite({
  ...plain,
  accounts: { join: "anyone" },
  data: {
    permits: records({ fields: {}, capacity: { max: 10 } }),
    addresses: records({
      owned: true,
      whenAccountDeleted: "delete",
      unique: ["accountId"],
      fields: { street: field.text(), link: field.privateLink({ path: "/a/$token" }) },
    }),
  },
});
// 106. Two records without fields for one subscription
// @ts-expect-error
await permits.payments.start({ ...tidy, every: "year", creates: { permits: [{}, {}] } });
// 107. A private link as the key of one's own record
// @ts-expect-error
await permits.data.addresses.upsert({ link: "token" }, { street: "x" });
// 108. A rule without fields
// @ts-expect-error
records({ fields: { name: field.text() }, unique: [[]] });
// 109. `answers` on a form where staff add questions
defineSite({
  ...basics,
  // @ts-expect-error
  data: { enquiries: form({ staffQuestions: true, fields: { answers: field.text() } }) },
});
// 110. Asking what is left without the teacher
const school2 = defineSite({
  ...plain,
  data: {
    teachers: content({ fields: { name: field.text() } }),
    lessons: records({
      fields: slots,
      capacity: [
        { max: 1, per: ["teacherId"], during: ["starts", "ends"] },
        { max: 2, during: ["starts", "ends"] },
      ],
    }),
  },
});
// @ts-expect-error
await school2.system.data.lessons.left({ starts: new Date(), ends: new Date() });

// 111 to 116: new in draft 8
// 111. An empty list of capacities
// @ts-expect-error
records({ fields: { day: field.date() }, capacity: [] });
const pool = defineSite({
  ...basics,
  data: {
    swims: records({
      fields: {
        starts: field.datetime(),
        ends: field.datetime(),
        boats: field.number(),
        rowers: field.number(),
      },
      capacity: [
        { max: 3, during: ["starts", "ends"], counts: "boats" },
        { max: 20, during: ["starts", "ends"], counts: "rowers" },
      ],
    }),
  },
});
// 112. What is left, when the rules count different things
// @ts-expect-error
pool.system.data.swims.left({ starts: new Date(), ends: new Date() });
// 113. Looking up one's own record by something that isn't a key
// @ts-expect-error
await permits.data.addresses.get({ street: "x" });
// 114. The same with a date
// @ts-expect-error
await permits.data.addresses.get(new Date());
// 115. Whether somebody else's payment belongs to a subscription
look(
  // @ts-expect-error
  (await bunkhouse.payments.list({ stays: "id" })).some((payment) => payment.subscription !== null),
);
// 116. A typo beside a good key
// @ts-expect-error
await cookery.system.data.bookings.get({ accountId: "a", classId: "x", clas: "y" });
// 117. The name of an open bill, which may be somebody's email
// @ts-expect-error
look((await bunkhouse.payments.bills({ stays: "id" })).map((bill) => bill.once));

// 118 to 128: new in draft 10
const silent = { name: "x", timeZone: "Europe/London", languages: ["en"] } as const;
// 118. Accounts without an address for the codes
// @ts-expect-error
defineSite({ ...silent, data: {}, accounts: { join: "anyone" } });
// 119. Payments without an address for the receipts
// @ts-expect-error
defineSite({ ...silent, data: {}, payments: { currencies: { GBP: "stripe" } } });
const quiet = defineSite({
  ...silent,
  data: { notes: records({ fields: { text: field.text() } }) },
});
// 120. An email from a site that sends none
// @ts-expect-error
await quiet.system.email.send({ to: { staff: "people.read" }, subject: "x", text: "x" });
const event = {
  kind: field.select({ options: ["Online", "In person"] }),
  venue: field.text({ optional: true }),
  title: field.text(),
};
// 121. Hiding a field that must be filled in
// @ts-expect-error
content({ fields: event, showIf: { title: { kind: "Online" } } });
// 122. Showing a field for an option that doesn't exist
// @ts-expect-error
content({ fields: event, showIf: { venue: { kind: "Offline" } } });
// 123. The address of an entry without a page
// @ts-expect-error
look((await paper.data.authors.get({ id: "id" }, { language: "en" }))!.url);
// 124. Search data of an entry without a page
// @ts-expect-error
look((await paper.data.authors.get({ id: "id" }, { language: "en" }))!.seo);
import { ActionForm, Form, RichText, useAction, useQuery } from "pakshi/react";
const story = (await paper.data.articles.get({ id: "id" }, { language: "en" }))!;
// 125. Text with parts, without saying how they look
// @ts-expect-error
look(RichText({ value: story.body }));
// 126. One of the parts forgotten
// @ts-expect-error
look(RichText({ value: story.body, blocks: { photo: () => null } }));
// 127. A field with the name of the search data
defineSite({
  ...basics,
  // @ts-expect-error
  data: { pages: content({ path: "/$slug", fields: { seo: field.text() } }) },
});
// 128. The time of the last change, by which Studio sorts what staff write
defineSite({
  ...basics,
  // @ts-expect-error
  data: { notes: content({ fields: { updatedAt: field.datetime() } }) },
});
// 129 to 135: search
import { site as archive } from "../sites/archive/src/site";
const library = {
  books: content({
    path: "/$slug",
    fields: {
      title: field.text(),
      slug: field.slug({ from: "title" }),
      pages: field.number(),
      notes: field.richText({ private: true }),
    },
  }),
  loans: records({ fields: { name: field.text() } }),
};
// 129. Searching without the feature
// @ts-expect-error
await cookery.search.find("bread");
// 130. A field that doesn't exist
// @ts-expect-error
defineSite({ ...basics, data: library, search: { books: ["titel"] } });
// 131. Showing words that may be private, without checking
const readers = defineSite({ ...basics, data: library, search: { books: ["title", "notes"] } });
// @ts-expect-error
look((await readers.search.find("x")).map(({ passage }) => passage.text.length));
// 132. A field without words
// @ts-expect-error
defineSite({ ...basics, data: library, search: { books: ["pages"] } });
// 133. Records, which nobody published
// @ts-expect-error
defineSite({ ...basics, data: library, search: { loans: ["name"] } });
// 134. A collection that isn't searched
// @ts-expect-error
await archive.search.find("silence", { in: ["films"] });
// 135. A title on a quote, which has none
// @ts-expect-error
look((await archive.search.find("silence")).map(({ entry }) => entry.title));

// 136 to 144: new in draft 11
const evening = {
  film: field.text(),
  format: field.select({ options: ["In the hall", "Online"] }),
  starts: field.datetime(),
  ends: field.datetime(),
};
// 136. A capacity for an option that doesn't exist
content({
  fields: evening,
  // @ts-expect-error
  capacity: { max: 1, during: ["starts", "ends"], where: { format: "Hall" } },
});
// 137. A capacity on content with a missing field
// @ts-expect-error
content({ fields: evening, capacity: { max: 1, during: ["starts", "end"] } });
// 138. A public transcript of a private video
defineSite({
  ...basics,
  data: {
    talks: content({
      // @ts-expect-error
      fields: { video: field.file({ private: true }), words: field.transcript({ from: "video" }) },
    }),
  },
});
// 139. A transcript of something that isn't there
defineSite({
  ...basics,
  data: {
    // @ts-expect-error
    talks: content({ fields: { video: field.file(), words: field.transcript({ from: "film" }) } }),
  },
});
// 140. The whole transcript of every talk in a list
// @ts-expect-error
look((await archive.data.talks.list({ limit: 5 })).items.map((talk) => talk.transcript));
// 141. A contact form that emails staff, on a site without a sender
defineSite({
  ...silent,
  // @ts-expect-error
  data: { enquiries: form({ fields: { message: field.text() }, notify: "staff" }) },
});
// 142. A private part inside a text
// @ts-expect-error
field.richText({ blocks: { clip: { url: field.text({ private: true }) } } });
// 143. More like nothing
// @ts-expect-error
await archive.search.like({});
const bakery = { ...plain, data: {} } as const;
// 144. The address of a product without a page
const baked = await defineSite({ ...bakery, shop: { deliverTo: ["GB"] } }).shop.products.get({
  id: "id",
});
// @ts-expect-error
look(baked!.url);
// 145 to 149: from Gemini's review of draft 10
// 145. A component that would lose the pictures and quotes
const Plain = ({ value }: { value: RichTextValue }) => value.plain;
// @ts-expect-error
Plain({ value: (await paper.data.articles.get({ id: "id" }, { language: "en" }))!.body });
// 146. A name that Pakshi keeps, inside a text
defineSite({
  ...basics,
  data: {
    posts: content({
      // @ts-expect-error
      fields: { body: field.richText({ blocks: { part: { id: field.text() } } }) },
    }),
  },
});
// 147. Search in nothing
defineSite({
  ...basics,
  data: { posts: content({ fields: { title: field.text() } }) },
  // @ts-expect-error
  search: { posts: [] },
});
// 148. A question for staff about a collection that isn't there
school.action("finishedLessons", "move", {
  needs: "finishedLessons.edit",
  label: "Move",
  // @ts-expect-error
  input: { roomId: field.reference({ to: "rooms" }) },
  run: () => {},
});
// 149. A field that shows only when it has a value itself
// @ts-expect-error
content({ fields: event, showIf: { venue: { venue: "Hall" } } });
// 150 to 153: from Fable's review of draft 10
// 150. Hiding a field that every entry must have
content({
  fields: { kind: field.select({ options: ["In person", "Online"] }), venue: field.text() },
  // @ts-expect-error
  showIf: { venue: { kind: "In person" } },
});
// 151. A reference inside a text
// @ts-expect-error
field.richText({ blocks: { related: { articleId: field.reference({ to: "articles" }) } } });
// 152. A role that nobody can set
defineSite({
  ...basics,
  accounts: {
    join: "anyone",
    // @ts-expect-error
    fields: { role: field.select({ options: ["member", "coach"], visitor: "hidden" }) },
  },
  data: {},
});
// 153. Search in a single without a page
defineSite({
  ...basics,
  data: { prices: single({ fields: { note: field.text() } }) },
  // @ts-expect-error
  search: { prices: ["note"] },
});
// 154. A default that forgets a language
defineSite({
  ...twoLanguages,
  data: {
    // @ts-expect-error
    home: single({ fields: { title: field.text({ translated: true, default: { en: "Hello" } }) } }),
  },
});
// 155. A default for each language, on a field that is the same in all of them
// @ts-expect-error
field.text({ default: { en: "Hello", pl: "Cześć" } });
const reception = defineSite({
  ...basics,
  data: {
    guests: records({
      fields: { table: field.text(), byBus: field.boolean() },
      capacity: [
        { name: "bus", max: 48, where: { byBus: true } },
        { name: "tables", max: 10, per: ["table"] },
      ],
    }),
  },
});
// 156. A rule that nobody named so
// @ts-expect-error
await reception.system.data.guests.left("buss");
// 157. A rule without the place that it asks for
// @ts-expect-error
await reception.system.data.guests.left("tables");
// 158. A limit for each account in a collection that belongs to nobody
records({
  fields: { month: field.text() },
  // @ts-expect-error
  capacity: { max: 2, per: ["accountId", "month"] },
});
// 159. A default that isn't a time
// @ts-expect-error
field.time({ default: "6.30pm" });
// 160. A private part inside a text, in a block with a label
field.richText({
  // @ts-expect-error
  blocks: { clip: { label: "Film", fields: { url: field.text({ private: true }) } } },
});
// 161. Something to do with an option that isn't there
const request = {
  status: field.select({ options: ["Needs a yes", "Yes"], default: "Needs a yes" }),
};
// @ts-expect-error
records({ fields: request, todo: { status: "Needs a yess" } });
// 162. Staff wait for a field that isn't there
// @ts-expect-error
records({ fields: request, todo: { state: "Yes" } });
// 163. Something waits for staff where they can't see it
// @ts-expect-error
records({ fields: request, todo: { status: "Needs a yes" }, staff: "hidden" });
// 164. What a visitor sent waits for staff, who can't change it
// @ts-expect-error
form({ fields: request, todo: { status: "Needs a yes" } });
// 166. A language that the site doesn't have
const boutique = defineSite({
  ...basics,
  languages: ["en", "fr"],
  data: {},
  payments: { currencies: { GBP: "stripe" } },
  shop: { deliverTo: ["GB"] },
}).shop;
// @ts-expect-error
await boutique.cart.set("id", 1, { language: "de" });
// 167. A most for a field that holds only one
// @ts-expect-error
field.reference({ to: "pets", max: 4 });
// 169. Records without an owner, that would keep an account
records({
  fields: { title: field.text() },
  // @ts-expect-error
  whenAccountDeleted: "refuse",
});

// 172. A key of the definition with a letter wrong
const misspelt = defineSite({
  name: "x",
  // @ts-expect-error
  timezone: "Europe/London",
  languages: ["en"],
  data: { notes: records({ fields: { text: field.text() } }) },
});
// The rest of the site keeps its types, so the one mistake is the only answer.
look<string | undefined>((await misspelt.system.data.notes.get({ id: "id" }))?.text);
// 173. A definition without its languages
// @ts-expect-error
defineSite({ name: "x", timeZone: "Europe/London", data: {} });

// 174 to 189: names from other tools
// 174. field.email
// @ts-expect-error
records({ fields: { email: field.email() } });
// 175. field.string
// @ts-expect-error
records({ fields: { name: field.string({ optional: true }) } });
// 176. field.enum
// @ts-expect-error
records({ fields: { kind: field.enum(["a", "b"]) } });
// 177. field.relation
// @ts-expect-error
records({ fields: { courseId: field.relation("courses") } });
// 178. "collections" for data
// @ts-expect-error
defineSite({ ...basics, data: {}, collections: {} });
// 179. "auth" for accounts
// @ts-expect-error
defineSite({ ...basics, data: {}, auth: { providers: ["google"] } });
// 180. findMany
// @ts-expect-error
await school.system.data.courses.findMany({ where: { title: "x" } });
// 181. find
// @ts-expect-error
await school.system.data.courses.find({ slug: "raag-yaman" });
// 182. findFirst
// @ts-expect-error
await food.system.data.referrals.findFirst({ where: { family: "Okafor" } });
// 183. insert
// @ts-expect-error
await food.system.data.referrals.insert({ family: "Okafor", people: 4 });
// 184. remove
// @ts-expect-error
await food.system.data.referrals.remove("id");
// 185. take
// @ts-expect-error
await school.system.data.courses.list({ take: 5, limit: 5 });
// 186. skip
// @ts-expect-error
await school.system.data.courses.list({ limit: 10, skip: 10 });
// 187. sort
// @ts-expect-error
await school.system.data.courses.list({ sort: { title: "asc" }, limit: 5 });
// 188. populate
// @ts-expect-error
await food.system.data.referrals.list({ populate: ["account"], limit: 5 });
// 189. filter
// @ts-expect-error
await food.system.data.referrals.list({ filter: { family: "Okafor" }, limit: 5 });

// 190 to 193: what staff may do
// 190. A button that doesn't say who may press it
// @ts-expect-error
school.action("finishedLessons", "undo", { label: "Undo", run: () => {} });
// 191. A name that Pakshi doesn't have
school.action("finishedLessons", "undo", {
  label: "Undo",
  // @ts-expect-error
  needs: "money",
  run: () => {},
});
// 192. The same in the code of a button
school.action("finishedLessons", "undo", {
  label: "Undo",
  needs: ["finishedLessons.edit", "payments.refund"],
  // @ts-expect-error
  run: ({ staff }) => void staff.can("finishedLessons.delete"),
});
// 193. A role with what only an owner has
defineSite({
  ...basics,
  data: { notes: records({ fields: { text: field.text() } }) },
  roles: {
    // @ts-expect-error
    helper: { label: "Helper", can: ["notes.edit", "staff.edit"] },
  },
});

// 194. A permission with a letter missing, among several
school.action("finishedLessons", "check", {
  label: "Check",
  // @ts-expect-error
  needs: ["finishedLessons.edit", "finishedLesson.read"],
  run: () => {},
});
// 195. A report for a role, which is no permission
school.report("totals", {
  label: "Totals",
  // @ts-expect-error
  needs: "bookkeeper",
  columns: { name: field.text() },
  rows: () => [],
});

// 196 to 197: which records take a place
// 356. A field for staff in a form, with nothing in it when the form is sent
// @ts-expect-error
form({ fields: { message: field.text(), answeredAt: field.datetime({ visitor: "hidden" }) } });
// 196. A capacity beside a status, without saying which records take a place
records({
  fields: {
    classId: field.reference({ to: "classes" }),
    status: field.select({ options: ["booked", "cancelled"], default: "booked" }),
  },
  // @ts-expect-error
  capacity: { max: 12, per: ["classId"] },
});
// 197. A filter of a capacity by its old name
records({
  fields: { classId: field.reference({ to: "classes" }), paid: field.boolean() },
  // @ts-expect-error
  capacity: { max: 12, per: ["classId"], when: { paid: true } },
});

// 198. Records of an account, and nothing about a deleted account
// @ts-expect-error
records({ owned: true, fields: { title: field.text() } });

// 199 to 201: who may do what with a field
// 199. What a person may do with a field, on a record
// @ts-expect-error
records({ fields: { note: field.text({ optional: true, visitor: "read" }) } });
// 200. A value that staff would lose with the list around it
records({
  fields: {
    // @ts-expect-error
    lines: field.list({ fields: { cost: field.number({ optional: true, staff: "hidden" }) } }),
  },
});
// 201. A field of accounts that staff couldn't change
defineSite({
  ...basics,
  data: {},
  // @ts-expect-error
  accounts: { join: "invited", fields: { number: field.text({ optional: true, staff: "read" }) } },
});

// 202. A price of a single, sold before staff have published it
const club = defineSite({
  ...plain,
  accounts: { join: "anyone" },
  data: { fees: single({ fields: { year: field.money({ currency: "GBP" }) } }) },
});
await club.payments.start({
  title: "A year",
  // @ts-expect-error
  amount: (await club.data.fees.get()).year,
  returnTo: "/",
});

// 203. Something to do that names a field which staff can't see
records({
  fields: {
    family: field.text(),
    risk: field.select({ options: ["low", "high"], default: "low", staff: "hidden" }),
  },
  // @ts-expect-error
  todo: { risk: "high" },
});

// 204 to 206: prices and amounts in several currencies
const courses = defineSite({
  ...basics,
  payments: { currencies: { INR: "razorpay", GBP: "stripe" } },
  data: {
    courses: records({
      fields: {
        price: field.price({ currencies: ["INR", "GBP"] }),
        paid: field.money({ currency: ["INR", "GBP"], optional: true }),
      },
    }),
  },
}).system.data.courses;
// 204. A price without its amount in one of the currencies
// @ts-expect-error
await courses.create({ price: { INR: money(4999, "INR") } });
// 205. A filter by a price
// @ts-expect-error
await courses.list({ where: { price: { lte: money(50, "GBP") } }, limit: 5 });
// 206. An amount in a currency that the field doesn't have
await courses.create({
  price: { INR: money(1, "INR"), GBP: money(1, "GBP") },
  // @ts-expect-error
  paid: money(1, "USD"),
});
// 207. The smallest units of an amount by their old name
// @ts-expect-error
look(money(25, "GBP").minor + 1);
// 208. A field that names a person, and isn't called ...Id
records({
  fields: {
    dish: field.text(),
    // @ts-expect-error
    cook: field.account(),
  },
});
// 209. A time to keep records that isn't a number of days, months or years
records({
  fields: { name: field.text() },
  // @ts-expect-error
  retain: "a year",
});
// 210. An amount added to a price that can be in another currency
const priced = (await courses.list({ currency: "GBP", limit: 5 })).items[0]!;
// @ts-expect-error
money.add(priced.price, money(5, "GBP"));
// 211. A read in a currency that no price of the site has
// @ts-expect-error
await courses.list({ currency: "EUR", orderBy: { price: "asc" }, limit: 5 });
// 212. A filter by an amount that can be in several currencies
// @ts-expect-error
await courses.list({ where: { paid: money(25, "GBP") }, limit: 5 });
// 213. A field that names a person, in a site without accounts
defineSite({
  ...basics,
  // @ts-expect-error
  data: { meals: records({ fields: { cookId: field.account() } }) },
});
// 214. A filter by the person and not by the field that holds the ID
const cooked = defineSite({
  ...basics,
  accounts: { join: "anyone" },
  data: { meals: records({ fields: { cookId: field.account() } }) },
}).system.data.meals;
// @ts-expect-error
await cooked.list({ where: { cook: "u1" }, limit: 5 });

// 215. An order by an amount that can be in several currencies
// @ts-expect-error
await courses.list({ orderBy: { paid: "asc" }, limit: 5 });
// 216. A price in a form, which has one input for each field
form({
  fields: {
    name: field.text(),
    // @ts-expect-error
    gift: field.money({ currency: ["INR", "GBP"] }),
  },
});

const shops = defineSite({
  ...plain,
  data: {
    shops: records({
      fields: {
        hours: field.group({ fields: { opens: field.time(), closes: field.time() } }),
        address: field.address(),
        answer: field.json<{ score: number }>({ optional: true }),
      },
    }),
  },
}).system.data.shops;
const headrow = { line1: "1 The Headrow", city: "Leeds", country: "GB" };
// 217. A group without one of its fields
await shops.create({
  // @ts-expect-error
  hours: { opens: "09:00" },
  address: headrow,
});
// 218. An address without a country
await shops.create({
  hours: { opens: "09:00", closes: "17:00" },
  // @ts-expect-error
  address: { line1: "1 The Headrow", city: "Leeds" },
});
// 219. A filter by a part of an address
// @ts-expect-error
await shops.list({ where: { address: { city: "Leeds" } }, limit: 5 });
// 220. A Date in a JSON value
records({
  fields: {
    // @ts-expect-error
    answer: field.json<{ asked: Date }>(),
  },
});
// 221. JSON in a form, where nobody could type it
form({
  fields: {
    name: field.text(),
    // @ts-expect-error
    answer: field.json(),
  },
});
// 222. A group by the name that it has elsewhere
// @ts-expect-error
records({ fields: { hours: field.object({ opens: field.time() }) } });

// 223. A string where formatted text belongs
const notes = defineSite({
  ...plain,
  data: { notes: records({ fields: { body: field.richText() } }) },
}).system.data.notes;
// @ts-expect-error
await notes.create({ body: "## Morning" });
// 224. A formatted default without one of the languages
defineSite({
  ...plain,
  languages: ["en", "fr"],
  data: {
    // @ts-expect-error
    rules: single({
      fields: {
        body: field.richText({ translated: true, default: { en: markdown("No *dogs*.") } }),
      },
    }),
  },
});
// 225. A string as the default of formatted text
// @ts-expect-error
records({ fields: { body: field.richText({ default: "**Soon**" }) } });
// 226. An address by another name
// @ts-expect-error
records({ fields: { where: field.location() } });
// 227. A Date in a JSON value inside a group
records({
  staff: "read",
  fields: {
    // @ts-expect-error
    last: field.group({ fields: { answer: field.json<{ asked: Date }>() } }),
  },
});
// 228. An email to the owner of a record, who may have no address
const [booking] = (
  await cookery.system.data.bookings.list({ include: { account: true }, limit: 5 })
).items;
if (booking?.account)
  await cookery.system.email.send({
    // @ts-expect-error
    to: booking.account.email,
    subject: "x",
    text: "x",
  });
// 229. A translated text in a block of a formatted text
content({
  fields: {
    // @ts-expect-error
    body: field.richText({ blocks: { quote: { words: field.text({ translated: true }) } } }),
  },
});
// 230. A list without a number
// @ts-expect-error
look((await food.system.data.referrals.list()).items);
// 231. A list with a filter and without a number
// @ts-expect-error
await food.system.data.referrals.list({ where: { status: "waiting" } });
// 232. A text that could be an ID or a slug
// @ts-expect-error
await food.system.data.referrals.get("okafor");
// 233. The number of all matches, without asking for it
// @ts-expect-error
look((await food.system.data.referrals.list({ limit: 5 })).total);
// 234. offset
// @ts-expect-error
await food.system.data.referrals.list({ limit: 5, offset: 5 });
// 235. All of them without `await`
// @ts-expect-error
look(food.system.data.referrals.all().length);
// 236. An account by a text
// @ts-expect-error
await food.system.accounts.get("asha@example.com");

// 240. A menu that begins with a page that the site doesn't have
const guide = { about: single({ path: "/about", fields: { story: field.text() } }) };
const bilingual = { ...basics, languages: ["en", "fr"], data: guide } as const;
// @ts-expect-error
defineSite({ ...bilingual, menus: { main: { label: "Main", default: [{ page: "abuot" }] } } });
// 241. A menu whose label isn't there in every language
defineSite({
  ...bilingual,
  // @ts-expect-error
  menus: { main: { label: "Main", default: [{ path: "/news", label: { en: "News" } }] } },
});
// 242. A menu that isn't there
const guided = defineSite({ ...bilingual, menus: { main: { label: "Main menu" } } });
// @ts-expect-error
await guided.menus.get("mian");
// 244. Menus of a site that has none
// @ts-expect-error
await food.menus.get("main");
// 245. A third level in a menu
defineSite({
  ...bilingual,
  menus: {
    main: {
      label: "Main",
      default: [
        {
          page: "about",
          items: [
            {
              page: "about",
              // @ts-expect-error
              items: [{ page: "about" }],
            },
          ],
        },
      ],
    },
  },
});
// 250. A list in an order that doesn't say how many
// @ts-expect-error
await food.system.data.referrals.list({ orderBy: { createdAt: "desc" } });
// 251. A key of which half is missing
// @ts-expect-error
await food.system.data.referrals.get({ family: "Okafor" });

const readOne = query({ input: { slug: field.text() }, run: ({ input }) => input.slug });
const sendOne = action({
  input: { photo: field.image(), glaze: field.text() },
  refusals: { too_late: "Booking closes the day before." },
  run: async ({ input }) => input.glaze,
});
// 301. Another library's schema as the input of a query
// @ts-expect-error
query({ input: { slug: { parse: String } }, run: ({ input }) => input });
// 302. The name that other tools have for run
// @ts-expect-error
action({ handler: async () => {} });
// 303. The account in an action that doesn't ask for one
// @ts-expect-error
action({ run: ({ account }) => account.id });
// 304. A reason that isn't among the refusals
// @ts-expect-error
action({ refusals: { too_late: "Too late." }, run: ({ refuse }) => refuse("closed") });
// 305. The answer of an action as if it were the value
// @ts-expect-error
look<string>(await sendOne({ photo: new File([], "x"), glaze: "Celadon" }));
// 306. The value before somebody looks whether it worked
// @ts-expect-error
look((await sendOne({ photo: new File([], "x"), glaze: "Celadon" })).value);
// 307. A query without what it needs
// @ts-expect-error
await readOne();
// 308. A misspelt input
// @ts-expect-error
await sendOne({ photo: new File([], "x"), glase: "Celadon" });
// 309. A limit as a number
// @ts-expect-error
action({ limit: 5, run: () => {} });
// 310. A slug as what a page passes
// @ts-expect-error
query({ input: { slug: field.slug({ from: "title" }) }, run: ({ input }) => input.slug });
// 311. go() as the router's own function
// @ts-expect-error
go({ to: "/thanks" });
// 312. How long to keep what a query reads
// @ts-expect-error
query({ cache: "5 minutes", run: () => 1 });
// 313. A reason without its sentence
// @ts-expect-error
action({ refusals: { closed: true }, run: () => {} });
// 246. OR as in another library
// @ts-expect-error
await food.system.data.referrals.list({ where: { OR: [{ status: "waiting" }] }, limit: 5 });
// 247. A value that may be missing, behind a reference
// @ts-expect-error
await paper.data.articles.list({ language: "en", where: { section: { name: maybe } }, limit: 5 });
// 248. A name that isn't there, in one of several lines
// @ts-expect-error
await food.system.data.referrals.list({ where: { or: [{ famly: "x" }] }, limit: 5 });
// 252. A filter that compares with nothing
// @ts-expect-error
await food.system.data.referrals.list({ where: { family: {} }, limit: 5 });
// 253. A start that may be missing
// @ts-expect-error
await food.system.data.referrals.list({ where: { family: { startsWith: maybe } }, limit: 5 });
// 254. A bound that may be missing
// @ts-expect-error
await food.system.data.referrals.list({ where: { family: { gte: "A", lt: maybe } }, limit: 5 });
// 255. An email in the name of the visitor
// @ts-expect-error
await food.email.send({ to: { staff: "people.read" }, subject: "x", text: "x" });
// 256. Somebody else's account in the name of the visitor
// @ts-expect-error
await food.accounts.get({ email: "asha@example.com" });
// 257. `mine`, which a page doesn't need
// @ts-expect-error
await cookery.data.bookings.mine.list({ limit: 5 });
// 258. The answers of a form, for the visitor
// @ts-expect-error
await clinic.data.enquiries.list({ limit: 5 });
// 320. Something in an answer that comes later
const slowly = query(() => ({ now: 1, later: Promise.resolve(2) }));
// @ts-expect-error
look((await slowly()).now);
// 321. The same deeper, in an action
const listed = action({ run: async () => ({ rows: [{ all: school.data.courses.all() }] }) });
const rows = await listed();
// @ts-expect-error
if (rows.ok) look(rows.value.rows);
// 259. A private field without looking whether the visitor may open it
const kept = (await school.data.courses.get({ slug: "raga" }, { withPrivate: true }))!;
// @ts-expect-error
look(kept.modules[0]!.lessons[0]!.video);
// 260. Private fields of a single, for the visitor
// @ts-expect-error
await cookery.data.home.get({ withPrivate: true });
// 266. A field with the name that says whether private fields are there
// @ts-expect-error
records({ fields: { opened: field.date() } });
// 340. A board of a field that has no options
const lessons = {
  topic: field.text(),
  level: field.select({ options: ["First", "Second"] }),
  startsAt: field.datetime(),
};
// @ts-expect-error
records({ fields: lessons, views: [{ board: "topic" }] });
// 341. A calendar of a field that isn't there
// @ts-expect-error
records({ fields: lessons, views: ["table", { calendar: ["startsAt", "endsAt"] }] });
// 261. Somebody else's payments in a page
// @ts-expect-error
await Array.fromAsync(school.payments.all({ accountId: "x" }));
// 262. The subscriptions of nobody
// @ts-expect-error
await school.system.payments.subscriptions();
// 263. A cart without a visitor
// @ts-expect-error
await store.system.shop.checkout.start();
// 267. A bill in a page for a record that nobody owns
// @ts-expect-error
await bunkhouse.payments.start({ ...tidy, for: { stays: "id" }, once: "rest" });
// 314. A query in place of an action
// @ts-expect-error
useAction(readOne);
// 315. An action in place of a query
// @ts-expect-error
useQuery(action(() => {}));
// 316. An input that the action doesn't take
// @ts-expect-error
look(ActionForm({ action: sendOne, children: (form) => form.errors.glase }));
// 317. A field of a form that isn't there
// @ts-expect-error
look(ActionForm({ action: sendOne, children: (form) => form.field("glase").id }));
// 318. A form that isn't in data
// @ts-expect-error
look(Form({ to: "enquiry", button: null, thanks: null, children: null }));
// 342. A handler without a name, as in other tools
// @ts-expect-error
cookery.on("payment.paid", async ({ payment }) => look(payment));
// 264. A reader who isn't an account
records({
  fields: { dish: field.text(), cookId: field.account() },
  // @ts-expect-error
  readers: ["dish"],
});
// 265. A change by somebody who only reads
const canteen = defineSite({
  ...basics,
  accounts: { join: "anyone" },
  data: { shifts: records({ fields: { cookId: field.account() }, readers: ["cookId"] }) },
});
await canteen.data.shifts.list({ limit: 5 });
// @ts-expect-error
await canteen.data.shifts.create({ cookId: "x" });
// 350. Something that select left out
const cards = await cookery.data.recipes.list({ limit: 5, select: { title: true, url: true } });
look([cards.items[0]!.title, cards.items[0]!.id]);
// @ts-expect-error
look(cards.items[0]!.photo);
// 351. A private field in select, without asking for it
// @ts-expect-error
await cookery.data.recipes.get({ slug: "bread" }, { select: { steps: true } });
// 352. Only some fields, as in another library
// @ts-expect-error
await cookery.data.recipes.all({ fields: { title: true } });
// 353. A sum of a text
// @ts-expect-error
await bunkhouse.system.data.stays.sum("name");
// 354. Groups as in another library
// @ts-expect-error
await bunkhouse.system.data.stays.groupBy({ by: ["dormId"] });
// 355. A row for each moment instead of each month
// @ts-expect-error
await bunkhouse.system.data.stays.count({ by: ["createdAt"] });
// 343. An event of one's own that Pakshi could send
defineSite({
  ...basics,
  data: {},
  // @ts-expect-error
  events: { "payment.late": { id: field.text() } },
});
const workshops = defineSite({
  ...basics,
  data: {},
  events: { "workshop.confirmed": { requestId: field.text(), on: field.date({ optional: true }) } },
});
await workshops.emit("workshop.confirmed", { requestId: "1" }, { once: "1" });
workshops.on("workshop.confirmed", {
  name: "x",
  run: ({ requestId, on }) => look([requestId, on]),
});
// 344. An event that carries something else than it says
// @ts-expect-error
await workshops.emit("workshop.confirmed", { request: "1" });
// 345. An event that isn't in the definition
// @ts-expect-error
await workshops.emit("workshop.confirm", { requestId: "1" });
// 346. A site without events of its own
// @ts-expect-error
await cookery.emit("workshop.confirmed", { requestId: "1" });
// 366. An event with a field that Pakshi fills in
defineSite({
  ...basics,
  data: {},
  // @ts-expect-error
  events: { "workshop.moved": { eventId: field.text() } },
});
// 367. An event that starts with a capital letter
defineSite({
  ...basics,
  data: {},
  // @ts-expect-error
  events: { "Workshop.moved": { id: field.text() } },
});
// 357. An account without the name that the site requires
const orchestra = defineSite({
  ...basics,
  accounts: { join: "invited", required: ["name"] },
  data: {},
});
const player = await orchestra.system.accounts.add({ email: "ada@example.com", name: "Ada" });
look(player.name.length);
// @ts-expect-error
await orchestra.system.accounts.add({ email: "ada@example.com" });
// 360. Reviews that nobody could approve
records({
  fields: { words: field.text() },
  // @ts-expect-error
  moderated: true,
  staff: "hidden",
});
const gallery = defineSite({
  ...basics,
  accounts: { join: "anyone" },
  data: {
    reviews: records({
      owned: true,
      whenAccountDeleted: "delete",
      moderated: true,
      fields: { words: field.text() },
    }),
  },
});
// 361. Whose a review is, for everybody
// @ts-expect-error
await gallery.data.reviews.all({ where: { accountId: "x" } });
// 362. What waits, among what is approved
// @ts-expect-error
await gallery.data.reviews.all({ where: { moderation: "waiting" } });
// 363. A review of a product, on a site that sells nothing
defineSite({
  ...basics,
  data: {
    // @ts-expect-error
    reviews: records({ fields: { productId: field.reference({ to: "shop/products" }) } }),
  },
});
const stall = defineSite({
  ...basics,
  data: { reviews: records({ fields: { productId: field.reference({ to: "shop/products" }) } }) },
  email: { from: "hello@stall.example" },
  payments: { currencies: { GBP: "stripe" } },
  shop: { deliverTo: ["GB"] },
});
// 364. Reviews of a product by its title
// @ts-expect-error
await stall.system.data.reviews.all({ where: { product: { title: "Mug" } } });
// 368. A currency from a field that accounts don't have
defineSite({
  ...basics,
  data: {},
  accounts: { join: "anyone", fields: { plan: field.text({ optional: true }) } },
  // @ts-expect-error
  payments: { currencies: { GBP: "stripe" }, currencyFrom: "paysIn" },
});
// 369. A currency from a field that isn't a choice
defineSite({
  ...basics,
  data: {},
  accounts: { join: "anyone", fields: { plan: field.text({ optional: true }) } },
  // @ts-expect-error
  payments: { currencies: { GBP: "stripe" }, currencyFrom: "plan" },
});
// 370. Code publishes its draft
// @ts-expect-error
await school.system.data.courses.drafts.publish("id");
// 371. A visitor's page writes a draft
// @ts-expect-error
await school.data.courses.drafts.create({ title: "Raag Yaman" });
const hall = defineSite({ ...basics, data: {}, secrets: ["DOOR_KEY"] });
hall.webhook("door", {
  signedWith: { secret: "DOOR_KEY", as: "standard" },
  input: { person: field.text(), at: field.datetime() },
  run: ({ input }) => look([input.person.length, input.at.getTime()]),
});
// 372. A webhook signed with a secret that the site doesn't have
hall.webhook("printer", {
  // @ts-expect-error
  signedWith: { secret: "PRINTER_KEY", as: "standard" },
  run: () => {},
});
// 373. A sender that Pakshi doesn't know, without its name for a message
// @ts-expect-error
hall.webhook("scale", {
  signedWith: { secret: "DOOR_KEY", as: { header: "X-Signature", hmac: "sha256" } },
  run: () => {},
});
// 374. An email about payments on a site without payments
// @ts-expect-error
await food.system.email.send({ to: { staff: "payments.read" }, subject: "Report", text: "Paid" });
// 375. An email to everybody on staff
// @ts-expect-error
await food.system.email.send({ to: "staff", subject: "Report", text: "Paid" });
// 376. Two different versions of an email
// @ts-expect-error
await food.system.email.send({
  to: "a@home.example",
  subject: "News",
  text: "One",
  parts: [{ text: "Two" }],
});
const office = defineSite({
  ...basics,
  permissions: { "reports.receive": "Receive reports" },
  data: { notes: records({ staff: "hidden", fields: { note: field.text() } }) },
});
await office.system.email.send({
  to: { staff: "reports.receive" },
  subject: "News",
  text: "Hello",
});
await store.system.email.send({ to: { staff: "reviews.publish" }, subject: "News", text: "Hello" });
// 377. A permission for a hidden collection
// @ts-expect-error
await office.system.email.send({ to: { staff: "notes.read" }, subject: "News", text: "Hello" });
// 381. Which price to charge when a collection has several
// @ts-expect-error
await cinema.payments.start({ title: "Club", price: { plans: true }, returnTo: "/" });
// 382. A field that is not a price
await school.payments.start({
  title: "Course",
  // @ts-expect-error
  price: { courses: "id", field: "title" },
  returnTo: "/",
});
// 383. An amount that overrides the published price
// @ts-expect-error
await school.payments.start({
  title: "Course",
  price: { courses: "id" },
  amount: money(1, "INR"),
  returnTo: "/",
});
// 384. A service that hears of an event that the site doesn't have
defineSite({
  ...basics,
  data: {},
  secrets: ["CRM_KEY"],
  // @ts-expect-error
  webhooks: { crm: { secret: "CRM_KEY", events: ["visit.asked"] } },
});
// 385. A service whose secret the site doesn't have
defineSite({
  ...basics,
  data: {},
  secrets: ["CRM_KEY"],
  // @ts-expect-error
  webhooks: { crm: { secret: ["CRM_KEY", "CRM_KEY_NEW"] } },
});
