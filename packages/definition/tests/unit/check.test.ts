import { siteFormat } from "@repo/definition";
import { expect, it } from "vitest";

import { checkDefinition, checkProvider } from "../../src/check.ts";
import {
  type CollectionDefinition,
  type FieldDefinition,
  type SiteDefinition,
} from "../../src/index.ts";

const text: FieldDefinition = { kind: "text" };
const optional = { kind: "text", optional: true } as const;
const siteOf = (
  collections: SiteDefinition["collections"],
  options: Partial<SiteDefinition> = {},
): SiteDefinition => ({
  format: siteFormat,
  name: "A site",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  collections,
  pages: {},
  secrets: [],
  handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
  ...options,
});
const classes: CollectionDefinition = {
  made: "content",
  path: "/$language/classes/$slug",
  fields: {
    title: text,
    slug: { kind: "slug", from: "title" },
    places: { kind: "number" },
    venue: optional,
    room: optional,
  },
  showIf: { venue: { title: "A" }, room: { venue: "B" } },
};
const classId: FieldDefinition = { kind: "reference", to: "classes" };
const bookings: CollectionDefinition = {
  made: "records",
  fields: { classId, link: { kind: "privateLink", path: "/b/$token" } },
  capacity: [{ max: { classId: "places" } }],
};

it("finds nothing wrong with a site that works", () => {
  const suppliers: CollectionDefinition = { made: "records", fields: { url: text } };
  const seats = { ...bookings, label: "Bookings (Seats)" };
  const collections = { classes, bookings, suppliers, "seats/bookings": seats };
  const menu = [{ collection: "bookings" }, { collection: "seats/bookings" }, "media"] as const;
  expect(checkDefinition(siteOf(collections, { studio: { menu } }))).toEqual([]);
});

const records = (fields: CollectionDefinition["fields"]): CollectionDefinition => ({
  made: "records",
  fields,
});
const about: CollectionDefinition = { made: "single", path: "/about", fields: { story: text } };
it.each<[string, SiteDefinition, string]>([
  [
    "a menu that begins with something that has no page",
    siteOf({ classes }, { menus: { main: { label: "Main", default: [{ page: "classes" }] } } }),
    'menus.main.default[0] leads to "classes", which is no page. Name a single() that has a path.',
  ],
  [
    "a menu with a third level",
    siteOf(
      { about },
      {
        menus: {
          main: {
            label: "Main",
            default: [{ page: "about", items: [{ page: "about", items: [{ page: "about" }] }] }],
          },
        },
      },
    ),
    "menus.main.default[0].items[0] has items of its own, and a menu has two levels. Move them up.",
  ],
  [
    "a menu whose label isn't there in every language",
    siteOf(
      { about },
      {
        languages: ["en", "fr"],
        menus: {
          main: { label: "Main", default: [{ page: "about", label: { en: "About us" } }] },
        },
      },
    ),
    "The label of menus.main.default[0] has no text for fr. Add it.",
  ],
  [
    "a collection with the name of a part of Pakshi",
    siteOf({ orders: records({ size: text }) }),
    '"orders" is the name of a part of Pakshi, and its permissions would be taken for that part\'s. Choose another name for this collection.',
  ],
  [
    "a role with a permission that isn't there",
    siteOf(
      { shirts: records({ size: text }) },
      { roles: { helper: { label: "Helper", can: ["shirt.edit"] } } },
    ),
    'roles.helper has "shirt.edit", and this site has no such permission. Write a collection or a part of Pakshi and what they may do there, as in "shirts.edit".',
  ],
  [
    "a role with the team, which only an owner has",
    siteOf(
      { shirts: records({ size: text }) },
      { roles: { helper: { label: "Helper", can: ["shirts.edit", "staff.edit"] } } },
    ),
    'roles.helper has "staff.edit", and only an owner has it. Remove it.',
  ],
  [
    "a rule for accounts on a record",
    siteOf({ shirts: records({ size: { kind: "text", changeNeeds: "staff.edit" } }) }),
    "shirts.size has changeNeeds, and only a field of accounts can. Remove it.",
  ],
  [
    "a field of content that staff couldn't write, though only they write content",
    siteOf({ news: { made: "content", fields: { score: { kind: "number", staff: "hidden" } } } }),
    'news.score has staff: "hidden", and only staff write this, so nobody could fill it in. Keep it in a collection made with records().',
  ],
  [
    "a value in a list that staff would lose when they save the list",
    siteOf({
      shirts: records({
        sizes: { kind: "list", fields: { name: text, cost: { kind: "number", staff: "hidden" } } },
      }),
    }),
    "shirts.sizes.cost is hidden from staff inside a list, and staff save that as a whole, so its value would be lost. Put the field beside it.",
  ],
  [
    "a new field with the name that another one had",
    siteOf({
      shirts: records({ cost: { ...text, renamedFrom: "price" }, price: { kind: "number" } }),
    }),
    'shirts.cost and shirts.price would share the values of "price". Choose another name for the new one of them.',
  ],
  [
    "a choice that is there twice",
    siteOf({ shirts: records({ size: { kind: "select", options: ["S", "M", "S"] } }) }),
    'shirts.size has the option "S" twice. Remove one of them.',
  ],
  [
    "a price that has one currency twice",
    siteOf({ shirts: records({ cost: { kind: "price", currencies: ["GBP", "INR", "GBP"] } }) }),
    'shirts.cost has the currency "GBP" twice. Remove one of them.',
  ],
  [
    "a field that names a person, in a site where nobody has an account",
    siteOf({ meals: records({ cookId: { kind: "account" } }) }),
    'meals.cookId names a person with an account, and the site has no accounts. Add accounts: { join: "anyone" } or "invited".',
  ],
  [
    "a secret that nobody could set",
    siteOf({}, { secrets: ["smsKey"] }),
    `"smsKey" can't be a secret. Use capital letters, numbers and underscores, such as SMS_KEY.`,
  ],
  [
    "a word instead of a language code",
    siteOf({}, { languages: ["english"] }),
    `"english" isn't a language. Use a code such as "en-GB" or "fr".`,
  ],
  [
    "records that all wait for staff",
    siteOf({ parcels: { ...records({ name: text }), todo: {} } }),
    `The todo of parcels is empty, so staff would have something to do with every record forever. Name what is still to be done, as in todo: { status: "New" }.`,
  ],
  [
    "a calendar that begins at a time and ends on a day",
    siteOf({
      lessons: {
        ...records({ startsAt: { kind: "datetime" }, until: { kind: "date" } }),
        views: [{ calendar: ["startsAt", "until"] }],
      },
    }),
    "The calendar of lessons begins with a datetime and ends with a date. Take two fields of the same kind.",
  ],
  [
    "a reference to nothing",
    siteOf({
      bookings: records({
        parts: { kind: "list", fields: { roomId: { ...classId, to: "rooms" } } },
      }),
    }),
    `bookings.parts.roomId points at "rooms", but there is no collection "rooms". The site has bookings.`,
  ],
  [
    "a default that forgets a language",
    siteOf(
      {
        front: {
          made: "single",
          fields: { title: { ...text, translated: true, default: { en: "Hi" } } },
        },
      },
      { languages: ["en", "fr"] },
    ),
    "The default of front.title has no text for fr. Add it.",
  ],
  [
    "a default that no clock shows",
    siteOf({ hours: { made: "single", fields: { opens: { kind: "time", default: "9:00" } } } }),
    `The default of hours.opens is "9:00", which isn't a time of day. Write it as in "09:00" or "18:30".`,
  ],
  [
    "a default that no calendar has",
    siteOf({ term: { made: "single", fields: { ends: { kind: "date", default: "2027-02-30" } } } }),
    `The default of term.ends is "2027-02-30", which isn't a day. Write it as in "2027-02-14".`,
  ],
  [
    "a translated text inside a list of which each language has its own",
    siteOf({
      front: {
        made: "single",
        fields: {
          rows: {
            kind: "list",
            translated: true,
            fields: { title: { ...text, translated: true } },
          },
        },
      },
    }),
    "front.rows.title is translated inside front.rows, and only the whole of that can be. Remove translated here, and set it on front.rows.",
  ],
  [
    "a slug that nobody would make in a block of a text",
    siteOf({
      front: {
        made: "single",
        fields: {
          title: text,
          body: {
            kind: "richText",
            blocks: { box: { slug: { kind: "slug", from: "title" }, title: text } },
          },
        },
      },
    }),
    "front.body.box.slug is a slug, which doesn't work inside a text. Put it into a collection, beside its lists.",
  ],
  [
    "a field with the name of the page's address",
    siteOf({ classes: { ...classes, fields: { ...classes.fields, url: text } } }),
    "classes.url has a name that Pakshi uses itself. Choose another name.",
  ],
  [
    "a path without its slug",
    siteOf({ classes: { ...classes, path: "/classes/$name" } }),
    "The path of classes has $name, but classes has no slug with that name. Use $slug, or change the path.",
  ],
  [
    "a path that all entries share",
    siteOf({ classes: { ...classes, path: "/$language/classes" } }),
    `The path of classes is the same for every entry. Add a slug, as in "/$language/classes/$slug".`,
  ],
  [
    "a capacity from something that isn't a number",
    siteOf({ classes, bookings: { ...bookings, capacity: [{ max: { classId: "title" } }] } }),
    "The capacity of bookings takes its number from classes.title, which isn't a number field. Use places.",
  ],
  [
    "conditions that wait for each other",
    siteOf({ classes: { ...classes, showIf: { venue: { room: "A" }, room: { venue: "B" } } } }),
    "In classes, showIf goes in a circle: venue needs room needs venue. Remove one of these conditions.",
  ],
  [
    "a language that doesn't exist",
    siteOf({ classes }, { languages: ["en", "english language"] }),
    `"english language" isn't a language. Use a code such as "en-GB" or "fr".`,
  ],
  [
    "a time zone that doesn't exist",
    siteOf({ classes }, { timeZone: "London" }),
    `"London" isn't a time zone. Use a name such as "Asia/Kolkata".`,
  ],
  [
    "a currency for a person that the site doesn't collect",
    siteOf(
      { classes },
      {
        accounts: {
          join: "anyone",
          signInWith: ["email"],
          fields: { paysIn: { kind: "select", options: ["GBP", "USD"], optional: true } },
        },
        payments: { currencies: { GBP: "stripe" }, currencyFrom: "paysIn" },
      },
    ),
    `accounts.paysIn has the option "USD", and the site doesn't collect it. Each option of payments.currencyFrom has to be in payments.currencies.`,
  ],
  [
    "a shop whose products share one page",
    siteOf(
      { classes },
      {
        payments: { currencies: { GBP: "stripe" } },
        shop: { deliverTo: ["GB"], path: "/products", fields: {} },
      },
    ),
    'The path of shop needs $slug, as in "/products/$slug".',
  ],
  [
    "a field that include would hide",
    siteOf({ classes, bookings: records({ classId, class: text }) }),
    "bookings.class has the name under which include adds what classId points at. Choose another name.",
  ],
  [
    "collections that delete each other",
    siteOf({
      a: records({ bId: { kind: "reference", to: "b", whenDeleted: "delete" } }),
      b: records({ aId: { kind: "reference", to: "a", whenDeleted: "delete" } }),
    }),
    `a and b delete each other. Use whenDeleted: "refuse" or "clear" in one of them.`,
  ],
  [
    "a page of Studio that the site doesn't have",
    siteOf({ suppliers: records({ url: text }) }, { studio: { menu: ["media"] } }),
    'studio.menu has "media", and this site has no content. Leave it out.',
  ],
  [
    "a list that is twice in the menu of Studio",
    siteOf(
      { clubPlaces: records({ url: text }) },
      { studio: { menu: [{ collection: "clubPlaces" }, { collection: "clubPlaces" }] } },
    ),
    'studio.menu has the collection "clubPlaces" twice. Remove one of them.',
  ],
  [
    "two lists that staff couldn't tell apart",
    siteOf({
      notes: records({ url: text }),
      notesB: { ...records({ url: text }), label: "notes" },
    }),
    'notesB and notes are both called "notes", so staff can\'t tell them apart in Studio. Give notesB another label.',
  ],
  [
    "a font that isn't a file or a name",
    siteOf({}, { pages: { look: { accent: "#b3261e", font: "inter.woff2;}" } } }),
    `pages.look.font is "inter.woff2;}". Write the path of a font file in public/, as in "/fonts/inter.woff2", or names as in CSS, such as "Georgia, serif".`,
  ],
])("explains %s", (_, site, problem) => {
  expect(checkDefinition(site)).toEqual([problem]);
});

it("lists all mistakes at once", () => {
  const bad = siteOf(
    {
      rooms: { ...classes, path: "/$name", showIf: {} },
      team: { made: "content", path: "/team/$id", fields: {} },
    },
    { timeZone: "x", languages: ["en", "en"] },
  );
  expect(checkDefinition(bad)).toHaveLength(3);
});

it("lets a payment provider ask only for keys with its own name in front", () => {
  expect(checkProvider("kitepay", ["KITEPAY_KEY"], "payment provider")).toEqual([]);
  expect(checkProvider("kitepay", ["STRIPE_SECRET_KEY"], "payment provider")).toEqual([
    'STRIPE_SECRET_KEY can\'t be a secret of the payment provider "kitepay". Begin its name with KITEPAY_.',
  ]);
  for (const id of ["stripe", "pakshi", "google"])
    expect(checkProvider(id, [`${id.toUpperCase()}_KEY`], "payment provider")).toEqual([
      `"${id}" can't be the id of a payment provider, because Pakshi uses it itself.`,
    ]);
});
