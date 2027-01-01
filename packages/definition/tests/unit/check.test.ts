import * as Schema from "effect/Schema";
import { expect, it } from "vitest";

import { checkDefinition, checkProvider, checkProviders } from "../../src/check.ts";
import {
  siteFormat,
  refuseFormat,
  type CollectionDefinition,
  type FieldDefinition,
  type SiteDefinition,
} from "../../src/index.ts";
import { parseSiteDefinition, SiteDefinitionSchema, strictly } from "../../src/schema.ts";
import type { SiteEmailMessage } from "../../src/wire.ts";

const register = {
  id: "school-register",
  package: "@school/register",
  options: {},
  permissions: { "school-register.attend": "Mark attendance" },
};

const text: FieldDefinition = { kind: "text" };
const optional = { kind: "text", optional: true } as const;
const siteOf = (
  collections: SiteDefinition["collections"],
  options: Partial<SiteDefinition> = {},
): SiteDefinition => ({
  format: siteFormat,
  name: "Ceramics school",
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

it("accepts separate Studio entries for school bookings and extension bookings", () => {
  const seats = { ...bookings, label: "Bookings (Seats)" };
  const collections = { classes, bookings, "seats/bookings": seats };
  const menu = [{ collection: "bookings" }, { collection: "seats/bookings" }, "media"] as const;
  expect(checkDefinition(siteOf(collections, { studio: { menu } }))).toEqual([]);
});

const records = (fields: CollectionDefinition["fields"]): CollectionDefinition => ({
  made: "records",
  fields,
});
const about: CollectionDefinition = { made: "single", path: "/about", fields: { story: text } };

const withPrecision = (decimals: number) =>
  siteOf({
    shipments: records({
      lines: { kind: "list", fields: { weight: { kind: "number", decimals } } },
    }),
  });

it.each([-1, 1.5, 101])("identifies the field with invalid precision %s", (decimals) => {
  expect(checkDefinition(withPrecision(decimals))).toEqual([
    expect.stringMatching(/shipments\.lines\.weight.*decimals.*0.*100/u),
  ]);
});

it.each([-1, 101])("rejects a serialized definition with %s decimal places", (decimals) => {
  expect(() => parseSiteDefinition(JSON.stringify(withPrecision(decimals)))).toThrow(
    /shipments.*lines.*weight.*decimals/u,
  );
});

it.each([0, 2, 100])("accepts number fields with %s decimal places", (decimals) => {
  const site = parseSiteDefinition(JSON.stringify(withPrecision(decimals)));
  expect(checkDefinition(site)).toEqual([]);
});

const venues = { kind: "select", options: ["Hall", "Garden"] } as const;

it.each([
  { default: "Pier" },
  { default: ["Hall"] },
  { many: true, default: "Hall" },
  { many: true, default: [] },
  { many: true, default: ["Hall", "Pier"] },
  { many: true, default: ["Hall", "Garden"], max: 1 },
])("rejects an invalid venue default inside a guest list, %j", (options) => {
  const guests = { kind: "list", fields: { venue: { ...venues, ...options } } } as const;
  expect(checkDefinition(siteOf({ bookings: records({ guests }) }))).toEqual([
    expect.stringMatching(/default.*bookings\.guests\.venue/u),
  ]);
});

it("checks the default destination of a staff action", () => {
  const site = siteOf({ bookings: records({ name: text }) });
  const input = {
    destination: { kind: "group", fields: { venue: { ...venues, default: "Pier" } } },
  } as const;
  const move = {
    collection: "bookings",
    name: "move",
    label: "Move",
    needs: "any staff",
    input,
  } as const;
  expect(checkDefinition({ ...site, handlers: { ...site.handlers, actions: [move] } })).toEqual([
    expect.stringMatching(/default.*bookings\.move.*destination\.venue.*Pier/u),
  ]);
});

it("allows a form to start with current venues or no optional choices", () => {
  const fields = {
    venue: { ...venues, default: "Garden" },
    alternatives: { ...venues, many: true, max: 1, default: ["Hall"] },
    visits: { ...venues, many: true, optional: true, default: [] },
  };
  expect(checkDefinition(siteOf({ bookings: { made: "form", fields } }))).toEqual([]);
});

it.each<[string, SiteDefinition, [string, ...string[]]]>([
  [
    "a menu link to a collection instead of a single page",
    siteOf({ classes }, { menus: { main: { label: "Main", default: [{ page: "classes" }] } } }),
    ["menus.main.default[0]", "classes", "single"],
  ],
  [
    "a third menu level",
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
    ["menus.main.default[0].items[0]", "two levels"],
  ],
  [
    "a missing French menu label",
    siteOf(
      { about },
      {
        languages: ["en", "fr"],
        menus: {
          main: { label: "Main", default: [{ page: "about", label: { en: "About us" } }] },
        },
      },
    ),
    ["menus.main.default[0]", "label", "fr"],
  ],
  [
    "a collection using the reserved orders name",
    siteOf({ orders: records({ size: text }) }),
    ["orders", "permissions"],
  ],
  [
    "a site claiming a module permission",
    siteOf({}, { modules: { classes: register }, permissions: register.permissions }),
    ["school-register.attend"],
  ],
  [
    "a module claiming the permission of its site alias",
    siteOf(
      {},
      {
        modules: { classes: { ...register, permissions: { "classes.attend": "Mark attendance" } } },
      },
    ),
    ["school-register", "classes.attend"],
  ],
  [
    "a hyphen in a module permission verb",
    siteOf(
      {},
      {
        modules: {
          classes: {
            ...register,
            permissions: { "school-register.mark-present": "Mark attendance" },
          },
        },
      },
    ),
    ["school-register.mark-present", "letter", "digits", "underscores"],
  ],
  [
    "two installations claiming the same module ID",
    siteOf({}, { modules: { classes: register, seats: register } }),
    ["school-register", "twice"],
  ],
  [
    "an unknown role permission",
    siteOf(
      { shirts: records({ size: text }) },
      { roles: { helper: { label: "Helper", can: ["shirt.edit"] } } },
    ),
    ["roles.helper", "shirt.edit", "shirts.edit"],
  ],
  [
    "an owner permission on a staff role",
    siteOf(
      { shirts: records({ size: text }) },
      { roles: { helper: { label: "Helper", can: ["shirts.edit", "staff.edit"] } } },
    ),
    ["roles.helper", "staff.edit", "owner"],
  ],
  [
    "an account change rule on a record",
    siteOf({ shirts: records({ size: { kind: "text", changeNeeds: "staff.edit" } }) }),
    ["shirts.size", "changeNeeds", "accounts"],
  ],
  [
    "a hidden field that only staff could fill in",
    siteOf({ news: { made: "content", fields: { score: { kind: "number", staff: "hidden" } } } }),
    ["news.score", "hidden"],
  ],
  [
    "a hidden field that staff would overwrite on a list save",
    siteOf({
      shirts: records({
        sizes: { kind: "list", fields: { name: text, cost: { kind: "number", staff: "hidden" } } },
      }),
    }),
    ["shirts.sizes.cost", "hidden", "list"],
  ],
  [
    "two fields sharing a stored name",
    siteOf({
      shirts: records({ cost: { ...text, renamedFrom: "price" }, price: { kind: "number" } }),
    }),
    ["shirts.cost", "shirts.price"],
  ],
  [
    "a repeated size option",
    siteOf({ shirts: records({ size: { kind: "select", options: ["S", "M", "S"] } }) }),
    ["shirts.size", '"S"', "twice"],
  ],
  [
    "a repeated price currency",
    siteOf({ shirts: records({ cost: { kind: "price", currencies: ["GBP", "INR", "GBP"] } }) }),
    ["shirts.cost", "GBP", "twice"],
  ],
  [
    "an account reference on a site without accounts",
    siteOf({ meals: records({ cookId: { kind: "account" } }) }),
    ["meals.cookId", "accounts"],
  ],
  ["an invalid secret name", siteOf({}, { secrets: ["smsKey"] }), ["smsKey", "secret"]],
  [
    "a language name in place of a code",
    siteOf({}, { languages: ["english"] }),
    ["english", "language"],
  ],
  [
    "an empty filter that marks every parcel for review",
    siteOf({ parcels: { ...records({ name: text }), todo: {} } }),
    ["parcels", "todo", "empty"],
  ],
  [
    "a table with no columns",
    siteOf({ classes: { ...classes, views: [{ table: [] }] } }),
    ["table", "classes", "empty"],
  ],
  [
    "a repeated column",
    siteOf({ classes: { ...classes, views: [{ table: ["room", "room"] }] } }),
    ["table", "room", "twice"],
  ],
  [
    "a plain and configured table together",
    siteOf({ classes: { ...classes, views: ["table", { table: ["room"] }] } }),
    ["table", "classes", "twice"],
  ],
  [
    "a table with a missing field",
    siteOf({ classes: { ...classes, views: [{ table: ["school"] }] } }),
    ["table", "classes", "school"],
  ],
  [
    "a table with a hidden field",
    siteOf({
      notes: {
        ...records({ code: { ...optional, staff: "hidden" } }),
        views: [{ table: ["code"] }],
      },
    }),
    ["table", "notes", "code", "staff"],
  ],
  [
    "a table with a draft value that does not fit in a summary",
    siteOf({
      news: {
        made: "content",
        fields: { body: { ...text, multiline: true } },
        views: [{ table: ["body"] }],
      },
    }),
    ["table", "news", "body"],
  ],
  [
    "a calendar on a form",
    siteOf({
      visits: { made: "form", fields: { day: { kind: "date" } }, views: [{ calendar: "day" }] },
    }),
    ["calendar", "visits"],
  ],
  [
    "a calendar mixing dates and timestamps",
    siteOf({
      lessons: {
        ...records({ startsAt: { kind: "datetime" }, until: { kind: "date" } }),
        views: [{ calendar: ["startsAt", "until"] }],
      },
    }),
    ["lessons", "datetime", "a date"],
  ],
  [
    "a nested reference to a missing collection",
    siteOf({
      bookings: records({
        parts: { kind: "list", fields: { roomId: { ...classId, to: "rooms" } } },
      }),
    }),
    ["bookings.parts.roomId", "rooms"],
  ],
  [
    "a translated default without French text",
    siteOf(
      {
        welcome: {
          made: "single",
          fields: { title: { ...text, translated: true, default: { en: "Hi" } } },
        },
      },
      { languages: ["en", "fr"] },
    ),
    ["welcome.title", "default", "fr"],
  ],
  [
    "a time default missing the leading zero",
    siteOf({ hours: { made: "single", fields: { opens: { kind: "time", default: "9:00" } } } }),
    ["hours.opens", '"9:00"', '"09:00"'],
  ],
  [
    "a nonexistent date in a default",
    siteOf({ term: { made: "single", fields: { ends: { kind: "date", default: "2027-02-30" } } } }),
    ["term.ends", "2027-02-30"],
  ],
  [
    "a translated field inside a translated list",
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
    ["front.rows.title", "translated"],
  ],
  [
    "a generated slug inside a rich text block",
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
    ["front.body.box.slug", "text"],
  ],
  [
    "a field using the reserved page URL",
    siteOf({ classes: { ...classes, fields: { ...classes.fields, url: text } } }),
    ["classes.url", "name"],
  ],
  [
    "an unknown slug in a route",
    siteOf({ classes: { ...classes, path: "/classes/$name" } }),
    ["classes", "$name", "$slug"],
  ],
  [
    "a route shared by every class",
    siteOf({ classes: { ...classes, path: "/$language/classes" } }),
    ["classes", "$slug"],
  ],
  [
    "a booking limit based on a text field",
    siteOf({ classes, bookings: { ...bookings, capacity: [{ max: { classId: "title" } }] } }),
    ["bookings", "classes.title", "places"],
  ],
  [
    "a visibility cycle",
    siteOf({ classes: { ...classes, showIf: { venue: { room: "A" }, room: { venue: "B" } } } }),
    ["classes", "showIf", "venue", "room"],
  ],
  [
    "a malformed second language code",
    siteOf({}, { languages: ["en", "en-GB extra"] }),
    ["en-GB extra", "language"],
  ],
  ["an unknown time zone", siteOf({}, { timeZone: "London" }), ["London", "time zone"]],
  [
    "an account currency missing from payment settings",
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
    ["accounts.paysIn", "USD", "payments.currencies"],
  ],
  [
    "a product route without a slug",
    siteOf(
      { classes },
      {
        payments: { currencies: { GBP: "stripe" } },
        shop: { deliverTo: ["GB"], path: "/products", fields: {} },
      },
    ),
    ["shop", "$slug"],
  ],
  [
    "a field that would overwrite an included class",
    siteOf({ classes, bookings: records({ classId, class: text }) }),
    ["bookings.class", "include", "classId"],
  ],
  [
    "a cascade that deletes both collections",
    siteOf({
      authors: records({ bookId: { kind: "reference", to: "books", whenDeleted: "delete" } }),
      books: records({ authorId: { kind: "reference", to: "authors", whenDeleted: "delete" } }),
    }),
    ["authors", "books", "delete"],
  ],
  [
    "a Studio media page without content",
    siteOf({ suppliers: records({ url: text }) }, { studio: { menu: ["media"] } }),
    ["studio.menu", "media", "content"],
  ],
  [
    "a Studio translations page with one language",
    siteOf(
      { news: { made: "content", fields: { title: { ...text, translated: true } } } },
      {
        languages: ["en"],
        studio: { menu: ["translations"] },
      },
    ),
    ["studio.menu", "translations", "several languages"],
  ],
  [
    "a role that opens a missing Studio page",
    siteOf({}, { studio: { byRole: { editor: { opensOn: { page: "register" } } } } }),
    ["studio.byRole.editor.opensOn", "register"],
  ],
  [
    "a missing replacement for the bookings list",
    siteOf(
      { classes, bookings },
      { studio: { replace: [{ screen: { collection: "bookings" }, page: "register" }] } },
    ),
    ["studio.replace", "register"],
  ],
  [
    "two pages replacing the same Studio screen",
    siteOf(
      {},
      {
        studio: {
          replace: [
            { screen: "visits", page: "today" },
            { screen: "visits", page: "traffic" },
          ],
        },
        handlers: {
          ...siteOf({}).handlers,
          pages: [
            { name: "today", label: "Today", needs: "any staff" },
            { name: "traffic", label: "Traffic", needs: "any staff" },
          ],
        },
      },
    ),
    ["studio.replace", "visits", "twice"],
  ],
  [
    "a misspelled Studio role",
    siteOf({}, { studio: { byRole: { edtor: { opensOn: "visits" } } } }),
    ["studio.byRole.edtor", "role"],
  ],
  [
    "a group that repeats a page from the same role's menu",
    siteOf(
      {},
      {
        studio: {
          byRole: { editor: { menu: ["visits", { group: "Reports", items: ["visits"] }] } },
        },
      },
    ),
    ["studio.byRole.editor.menu", "visits", "twice"],
  ],
  [
    "a repeated Studio menu entry",
    siteOf(
      { clubPlaces: records({ url: text }) },
      { studio: { menu: [{ collection: "clubPlaces" }, { collection: "clubPlaces" }] } },
    ),
    ["studio.menu", "clubPlaces", "twice"],
  ],
  [
    "collection labels differing only in case",
    siteOf({
      notes: records({ url: text }),
      memos: { ...records({ url: text }), label: "notes" },
    }),
    ["memos", "notes", "label"],
  ],
  [
    "an invalid font path",
    siteOf({}, { pages: { look: { accent: "#b3261e", font: "inter.woff2;}" } } }),
    ["pages.look.font", "inter.woff2;}"],
  ],
])("reports %s", (_, site, details) => {
  const problems = checkDefinition(site);
  expect(problems).toHaveLength(1);
  for (const detail of details) expect(problems[0]).toContain(detail);
});

it("reports errors in the time zone, languages and class route together", () => {
  const site = siteOf(
    { classes: { ...classes, path: "/classes/$course" } },
    { timeZone: "Dublin", languages: ["fr", "fr"] },
  );
  const problems = checkDefinition(site);
  expect(problems).toHaveLength(3);
  expect(problems).toEqual(
    expect.arrayContaining([
      expect.stringContaining("Dublin"),
      expect.stringMatching(/languages.*"fr"/u),
      expect.stringContaining("$course"),
    ]),
  );
});

it("limits a payment provider to its own key prefix", () => {
  expect(checkProvider("kitepay", ["KITEPAY_KEY"], "payment provider")).toEqual([]);
  expect(checkProvider("kitepay", ["STRIPE_SECRET_KEY"], "payment provider")).toEqual([
    expect.stringMatching(/STRIPE_SECRET_KEY.*kitepay.*KITEPAY_/u),
  ]);
});

it.each(["stripe", "pakshi", "google"])("reserves the provider name %s", (id) => {
  expect(checkProvider(id, [], "payment provider")).toEqual([expect.stringContaining(id)]);
});

it("refuses a translation that drops a protected email fact or uses an unknown value", () => {
  const defaults = {
    en: {
      subject: "Booked",
      heading: "Your place",
      opening: "Hello {student}",
      facts: { seats: "Seats" },
    },
    fr: { subject: "Réservé", heading: "Votre place", opening: "Bonjour {name}", facts: {} },
  };
  const booking = {
    title: "Booking",
    when: "When a student signs up.",
    revision: 1,
    editable: [],
    example: { student: "Ada", seats: 2 },
    defaults,
  };
  const site = siteOf(
    {},
    {
      languages: ["en", "fr"],
      email: { from: "hello@school.example", messages: { booking } },
    },
  );
  expect(checkDefinition(site)).toEqual(
    expect.arrayContaining([
      expect.stringContaining("fr.facts"),
      expect.stringContaining("{name}"),
    ]),
  );
});

it("refuses a form reply that could expose private or staff answers or reach the wrong address", () => {
  const fields = {
    email: { kind: "text", format: "email", private: true },
    owner: { kind: "text", format: "email", visitor: "hidden", optional: true },
    notes: { kind: "text", private: true },
    decision: { kind: "text", visitor: "hidden", optional: true },
    places: { kind: "number" },
  } as const;
  const received = {
    title: "Enquiry received",
    when: "A student sends an enquiry.",
    revision: 1,
    editable: [],
    example: { notes: "Message", decision: "Yes", places: "two" },
    optional: ["notes"],
    defaults: {
      en: { subject: "Received", heading: "Thanks", opening: "Hello", facts: { notes: "Notes" } },
    },
  };
  const form = { made: "form", fields, reply: "received" } as const;
  const problems = checkDefinition(
    siteOf(
      { enquiries: form, applications: { ...form, reply: "missing" } },
      { languages: ["en"], email: { from: "hello@school.example", messages: { received } } },
    ),
  );
  for (const part of ["email address", "notes", "decision", "places", "missing"])
    expect(problems).toContainEqual(expect.stringContaining(part));
});

it("refuses two competing schemas for the same banner version", () => {
  const site = siteOf({
    pages: {
      made: "content",
      fields: {
        sections: {
          kind: "blocks",
          types: { banner: { title: text }, winter: { caption: text }, summer: { heading: text } },
          versions: { winter: { of: "banner", number: 2 }, summer: { of: "banner", number: 2 } },
        },
      },
    },
  });
  expect(checkDefinition(site)).toContainEqual(expect.stringContaining("pages.sections"));
});

it.each([
  ["staff.edit", "Manage staff"],
  ["bookings.read", "See bookings"],
  ["bookings.edit", "Edit bookings"],
  ["other/bookings.approve", "Approve bookings"],
  ["bookings.approve", "  "],
])("rejects an invalid extension declaration for %s in a built site", (name, label) => {
  const definition = siteOf(
    { "choir/bookings": records({ singer: text }) },
    { extensions: [{ id: "choir", permissions: { [name]: label } }] },
  );
  const built = parseSiteDefinition(JSON.stringify(definition));
  expect(checkDefinition(built)).toContainEqual(expect.stringContaining(name));
});

it("rejects a built tile that takes another extension's permission", () => {
  const definition = siteOf(
    {},
    {
      extensions: [
        { id: "choir", permissions: { "bookings.approve": "Approve rehearsals" } },
        { id: "opera", permissions: { "bookings.approve": "Approve auditions" } },
      ],
    },
  );
  const tiles = [{ name: "opera/pending", label: "Pending", needs: "choir/bookings.approve" }];
  const built = parseSiteDefinition(
    JSON.stringify({ ...definition, handlers: { ...definition.handlers, tiles } }),
  );
  expect(checkDefinition(built)).toContainEqual(
    expect.stringMatching(/opera\/pending.*choir\/bookings.approve/u),
  );
});

const branches = records({ name: text });
const branchId = { kind: "reference", to: "branches" } as const;
const requests = { ...records({ branchId }), staffScope: "branchId" };

it("keeps shops with tax providers off Runtimes that would ignore the calculator", () => {
  const site = siteOf(
    {},
    {
      shop: {
        deliverTo: ["GB"],
        path: "/products",
        fields: {},
        taxProviders: { postcode: { title: "Postcode", secrets: {} } },
      },
    },
  );
  expect(refuseFormat(site.format, { oldest: 5, newest: 6 })).toMatch(/newer version/u);
  expect(checkProviders(site)).toEqual([]);
  expect(checkProviders({ ...site, format: 6 })).toContainEqual(expect.stringMatching(/format 7/u));
});

it("keeps staffScope when reading a built site", () => {
  const parsed = parseSiteDefinition(JSON.stringify(siteOf({ requests, branches })));
  expect(refuseFormat(parsed.format, { oldest: 5, newest: 5 })).toMatch(/newer version/u);
  expect(parsed.collections.requests?.staffScope).toBe("branchId");
  expect(checkDefinition(parsed)).toEqual([]);
});

it.each([
  { staffScope: "missingId" },
  { fields: { branchId: text } },
  { fields: { branchId: { ...branchId, optional: true } } },
  { fields: { branchId: { ...branchId, many: true } } },
  { fields: { branchId: { ...branchId, whenDeleted: "delete" } } },
  { fields: { group: { kind: "group", fields: { branchId } } }, staffScope: "group.branchId" },
  { showIf: { branchId: { active: true } } },
  { owned: true, whenAccountDeleted: "delete" },
  { moderated: true },
  { made: "form" },
  { made: "content" },
  { made: "single" },
  { staff: "hidden" },
] as const)("rejects an invalid scope on requests, %j", (options) => {
  const site = siteOf({ requests: { ...requests, ...options }, branches });
  expect(checkDefinition(site)).toContainEqual(expect.stringContaining("requests.staffScope"));
});

it.each(["accounts", "shop/products", "crm/requests"])("refuses staffScope on %s", (name) => {
  expect(checkDefinition(siteOf({ [name]: requests, branches }))).toContainEqual(
    expect.stringContaining(`${name}.staffScope`),
  );
});

it.each([
  ["branches", {}],
  ["requests", {}],
  ["shop/products", { "shop/products": branches }],
  ["crm/branches", { "crm/branches": branches }],
  ["accounts", { accounts: branches }],
  ["branches", { branches: classes }],
  ["branches", { branches: { ...branches, made: "form" } }],
  ["branches", { branches: { ...branches, moderated: { except: [] } } }],
  ["branches", { branches: { ...branches, staff: "hidden" } }],
  ["branches", { branches: { ...branches, owned: true, whenAccountDeleted: "keep" } }],
  [
    "branches",
    { branches: { ...requests, fields: { branchId: { ...branchId, to: "requests" } } } },
  ],
  [
    "branches",
    {
      branches: { ...requests, fields: { branchId: { ...branchId, to: "regions" } } },
      regions: branches,
    },
  ],
] as const)("refuses an unsupported staff directory %s in %j", (to, others) => {
  const site = siteOf({
    ...others,
    requests: { ...requests, fields: { branchId: { ...branchId, to } } },
  });
  expect(checkDefinition(site)).toContainEqual(expect.stringContaining("requests.staffScope"));
});

it("refuses to describe staffScope in a format that could ignore it", () => {
  expect(checkDefinition(siteOf({ requests, branches }, { format: 5 }))).toContainEqual(
    expect.stringContaining("staffScope"),
  );
});

const receipt = {
  title: "Receipt",
  when: "A student pays.",
  revision: 1,
  editable: ["note"],
  example: { seats: 2, amount: "AUD 120" },
  defaults: {
    en: {
      subject: "Booked",
      heading: "Your place",
      opening: "Welcome",
      facts: { seats: "Seats", amount: "Paid" },
    },
  },
  layout: ["heading", { table: ["seats"], total: "amount" }, "opening", "note"],
} as const;

const receipts = (message: SiteEmailMessage) =>
  ({
    languages: ["en"],
    email: { from: "hello@school.example", messages: { receipt: message } },
  }) as const;

it("accepts a receipt with an editable note and refuses extra content in a layout group", () => {
  const site = siteOf({}, receipts(receipt));
  expect(checkDefinition(site)).toEqual([]);
  const read = Schema.decodeUnknownSync(SiteDefinitionSchema, strictly);
  expect(read(site)).toEqual(site);
  const mixed = {
    ...receipt,
    layout: ["heading", "opening", "note", { facts: ["seats"], table: [], total: "amount" }],
  } as const;
  expect(() => read(siteOf({}, receipts(mixed)))).toThrow(/layout/u);
});

it("reports missing, repeated and unknown parts of a named email", () => {
  const problems = checkDefinition(
    siteOf(
      {},
      receipts({
        ...receipt,
        layout: [
          "heading",
          "heading",
          { facts: ["seats"] },
          { table: ["student"], total: "seats" },
        ],
      }),
    ),
  );
  for (const part of ["heading", "opening", "note", "seats", "amount", "student"])
    expect(problems).toContainEqual(expect.stringContaining(`"${part}"`));
});

it("refuses a form reply with a total even when all its answers are public", () => {
  const fields = {
    email: { kind: "text", format: "email" },
    seats: { kind: "number" },
    amount: text,
  } as const;
  const form = { made: "form", fields, reply: "receipt" } as const;
  expect(checkDefinition(siteOf({ bookings: form }, receipts(receipt)))).toEqual([
    expect.stringMatching(/bookings.reply.*total/u),
  ]);
});

const action = { labels: { en: "View booking" }, exampleUrl: "https://school.example/sample" };
const linked = { ...receipt, action, layout: [...receipt.layout, "button"] } as const;

it("allows optional rows but refuses unknown facts, repeats and optional totals", () => {
  const read = Schema.decodeUnknownSync(SiteDefinitionSchema, strictly);
  const site = siteOf({}, receipts({ ...linked, optional: ["seats"] }));
  expect(read(site)).toEqual(site);
  expect(checkDefinition(site)).toEqual([]);
  for (const optional of [["missing"], ["seats", "seats"], ["amount"]]) {
    expect(checkDefinition(siteOf({}, receipts({ ...linked, optional })))).toEqual([
      expect.stringContaining("optional"),
    ]);
  }
});

it("rejects wording that depends on an optional row", () => {
  const defaults = { en: { ...receipt.defaults.en, opening: "Booked {seats} seats" } };
  const site = siteOf({}, receipts({ ...receipt, defaults, optional: ["seats"] }));
  expect(checkDefinition(site)).toEqual([expect.stringMatching(/opening.*\{seats\}/u)]);
});

it("accepts a protected button only once and only with an action", () => {
  const read = Schema.decodeUnknownSync(SiteDefinitionSchema, strictly);
  const site = siteOf({}, receipts(linked));
  expect(checkDefinition(read(site))).toEqual([]);
  const { layout, ...withoutLayout } = linked;
  for (const message of [
    { ...receipt, action },
    { ...linked, layout: [...layout, "button"] },
    { ...receipt, layout: linked.layout },
    withoutLayout,
  ] as const) {
    expect(checkDefinition(siteOf({}, receipts(message)))).toContainEqual(
      expect.stringMatching(/layout.*button/u),
    );
  }
  const extra = { ...linked, action: { ...action, url: "https://school.example/real" } };
  expect(() => read(siteOf({}, receipts(extra)))).toThrow(/action/u);
});

it("requires plain button labels for exactly the translations and a safe HTTPS example", () => {
  for (const labels of [
    {},
    { en: " " },
    { en: "{seats}" },
    { en: "<b>Go</b>" },
    { en: "Go", fr: "Voir" },
  ]) {
    const message = { ...linked, action: { ...action, labels } };
    expect(checkDefinition(siteOf({}, receipts(message)))).toContainEqual(
      expect.stringContaining("action.labels"),
    );
  }
  for (const exampleUrl of [
    "/book",
    "http://localhost/book",
    "https://user:pass@school.example/book",
    "https://school.example/a b",
  ]) {
    const message = { ...linked, action: { ...action, exampleUrl } };
    expect(checkDefinition(siteOf({}, receipts(message)))).toContainEqual(
      expect.stringContaining("action.exampleUrl"),
    );
  }
});

it("refuses automatic replies with actions even when a visitor supplies a public URL", () => {
  const fields = { email: { kind: "text", format: "email" }, actionUrl: text } as const;
  const form = { made: "form", fields, reply: "receipt" } as const;
  const message = {
    ...linked,
    example: { actionUrl: "https://visitor.example" },
    defaults: { en: { ...receipt.defaults.en, facts: {} } },
    layout: ["heading", "opening", "button", "note"],
  } as const;
  expect(checkDefinition(siteOf({ bookings: form }, receipts(message)))).toEqual([
    expect.stringMatching(/bookings.reply.*button/u),
  ]);
});

const audience = {
  kind: "collection",
  name: "guests",
  label: "Guests",
  needs: ["bookings.read"],
  collection: "bookings",
  to: "guest",
  input: {},
} as const;
const mailing = siteOf({
  bookings: records({
    guest: { kind: "text", format: "email" },
    contact: text,
    internal: { kind: "text", format: "email", staff: "hidden", optional: true },
    emergency: { kind: "text", format: "email", private: true },
  }),
  archive: { ...records({ guest: { kind: "text", format: "email" } }), staff: "hidden" },
  "seats/orders": records({ guest: { kind: "text", format: "email" } }),
});
const withAudiences = (audiences: NonNullable<SiteDefinition["handlers"]["audiences"]>) => ({
  ...mailing,
  handlers: { ...mailing.handlers, audiences },
});

it.each([
  { to: "contact" },
  { to: "internal" },
  { to: "emergency" },
  { to: "accountId" },
  { collection: "archive" },
  { collection: "missing" },
  { collection: "seats/orders" },
  { needs: ["bookings.mail"] },
  { needs: [] },
  { label: " " },
  { input: { archiveId: { kind: "reference", to: "archive" } } },
  { input: { orderId: { kind: "reference", to: "seats/orders" } } },
  { input: { workshopId: { kind: "reference", to: "missing" } } },
] as const)("rejects an invalid audience in a release, %j", (change) => {
  const site = parseSiteDefinition(JSON.stringify(withAudiences([{ ...audience, ...change }])));
  expect(checkDefinition(site)).toContainEqual(expect.stringContaining("guests"));
});

it("accepts an earlier release without audience definitions", () => {
  const site = parseSiteDefinition(JSON.stringify({ ...mailing, format: 5 }));
  expect(checkDefinition(site)).toEqual([]);
});

it("rejects two audiences with the same name in a release", () => {
  expect(checkDefinition(withAudiences([audience, audience]))).toContainEqual(
    expect.stringContaining("guests"),
  );
});

it("refuses collection options on a custom selector in a serialized definition", () => {
  const site = withAudiences([audience]);
  expect(() =>
    parseSiteDefinition(
      JSON.stringify({
        ...site,
        handlers: { ...site.handlers, audiences: [{ ...audience, kind: "custom" }] },
      }),
    ),
  ).toThrow(/audiences/u);
});
