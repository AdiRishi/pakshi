import {
  action,
  Database,
  defineModule,
  fields,
  group,
  page,
  pageByOffset,
  screen,
  type Json,
  type JsonObject,
  type ModuleHandlers,
  type PageDefinition,
  type RuntimeModule,
} from "@pakshi/runtime";
import type {
  ActionResult,
  Badges,
  HealthProblem,
  PageEntry,
  RowPage,
  SaveResult,
  StudioEntry,
} from "@repo/studio-contract/site";
import { env } from "cloudflare:workers";
import { sql } from "drizzle-orm";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { expect, it, vi } from "vitest";

import { openRelease } from "../../src/index.ts";

const kennel = defineModule({
  name: "kennel",
  options: Schema.Struct({ dogs: Schema.Int }),
  permissions: {
    look: { label: { en: "See the dogs", fr: "Voir les chiens" } },
    walk: { label: "Walk the dogs", needs: "look" },
    sell: { label: "Sell the dogs" },
  },
  make: Effect.fnUntraced(function* ({ dogs }) {
    const { db, run } = yield* Database;
    const all = Array.from({ length: dogs }, (_, index) => ({
      id: `dog-${index + 1}`,
      name: `Dog ${index + 1}`,
      chip: `secret-${index + 1}`,
    }));
    return {
      studio: [
        page("dogs", {
          label: { en: "Dogs", fr: "Chiens" },
          icon: "heart",
          permission: ["look", "walk"],
          badge: Effect.map(
            run(db.all<{ dogs: number }>(sql`SELECT ${dogs} AS dogs`)),
            ([row]) => row?.dogs ?? 0,
          ),
          fields: {
            name: fields.text({ required: true }),
            born: fields.date(),
            breed: fields.select(["collie", "pug"], { readOnly: true }),
          },
          filters: ["name"],
          list: pageByOffset(({ limit, offset }) =>
            Effect.succeed(all.slice(offset, offset + limit)),
          ),
          create: {
            permission: "sell",
            run: ({ key, values }) =>
              Effect.succeed({ status: "refused", message: `${key}: ${values.name}` } as const),
          },
          update: ({ id, changes }) =>
            Effect.succeed({
              status: "refused",
              message: `${id}: ${JSON.stringify(changes)}`,
            } as const),
          delete: {
            permission: "sell",
            confirm: "Its new owner gets an email.",
            run: () => Effect.succeed({ status: "deleted" } as const),
          },
          empty: "Every dog has a home",
          actions: {
            walk: action({
              label: "Walk",
              confirm: "The dog comes back tired.",
              permission: "walk",
              input: { minutes: fields.integer({ required: true, default: 20 }) },
              run: ({ id, input }) =>
                Effect.succeed({ status: "done", message: `${id}, ${input.minutes} min` } as const),
            }),
            feed: action({
              label: "Feed them all",
              record: false,
              run: () => Effect.succeed({ status: "done" } as const),
            }),
          },
        }),
        group("yard", { label: "Yard", icon: "map" }, [
          screen("/yard/gate", { label: "Gate", permission: "walk" }),
        ]),
      ],
    };
  }),
});

const garden = defineModule({
  name: "garden",
  options: Schema.Struct({}),
  permissions: { dig: { label: "Dig" } },
  make: () =>
    Effect.succeed({
      studio: [
        group("yard", { label: "Another name" }, [
          screen("/yard/beds", { label: "Beds", permission: "dig" }),
        ]),
        page("plants", {
          label: "Plants",
          permission: "dig",
          fields: { name: fields.text() },
          list: () =>
            Effect.succeed({
              items: Array.from({ length: 4_000 }, (_, id) => ({ id: String(id) })),
              nextCursor: null,
            }),
        }),
      ],
    }),
});

async function open(
  dogs = 2,
  modules: readonly { module: RuntimeModule; options: JsonObject }[] = [
    { module: garden, options: {} },
  ],
) {
  const unused = async () => {
    throw new Error("These tests send no jobs.");
  };
  const release = await Effect.runPromise(
    openRelease({
      db: env.DB,
      files: env.FILES,
      limiter: env.LIMITER,
      images: env.IMAGES,
      moduleSecret: "one long secret for each environment",
      queue: { send: unused, sendBatch: unused },
      secrets: {},
      environment: {
        id: "kennel",
        siteOrigin: "https://kennel.example",
        publicUrl: "https://staff.example/",
        mode: "simulated",
        preview: false,
        release: null,
      },
      site: { handlers: [], schedules: [] },
      modules: [{ module: kennel, options: { dogs } }, ...modules],
    }),
  );
  await Effect.runPromise(release.prepare({ hides: false, live: () => undefined }));
  const as =
    (id: string, permissions: readonly string[]) =>
    async <Result>(path: string, input: Json = null) => {
      const found = release.findStaffOperation("/api/" + path);
      if (!found?.run) throw new Error("Unknown staff operation.");
      if (
        id !== "operator" &&
        found.permissions &&
        !found.permissions.some((id) => permissions.includes(id))
      )
        throw new Error("Forbidden");
      const staff = { id, email: null, owner: id === "operator", permissions };
      const result = await Effect.runPromise(
        release.runStaff(found.run(input), { waitUntil: () => {}, callSite: null, staff }),
      );
      // SAFETY: The Runtime encodes each result with the schema this contract type comes from.
      return result as Result;
    };
  return {
    member: (...permissions: string[]) => as("mara", permissions),
    operator: as("operator", []),
    release,
  };
}

const outline = (entries: readonly StudioEntry[]) =>
  entries.map((entry) =>
    entry.type === "group"
      ? { [entry.name]: entry.entries.map(({ address }) => address) }
      : entry.address,
  );

it("offers each member only what their permissions open, in the site's order", async () => {
  const { member } = await open();
  const entries = async (...permissions: string[]) =>
    outline(await member(...permissions)<readonly StudioEntry[]>("studio/entries"));
  expect(await entries("kennel.look")).toEqual(["/pages/kennel/dogs"]);
  expect(await entries("kennel.walk", "garden.dig", "jobs.read", "team.manage")).toEqual([
    "/pages/kennel/dogs",
    { yard: ["/yard/gate", "/yard/beds"] },
    "/pages/garden/plants",
    { activity: ["/activity/jobs"] },
    "/team",
  ]);
  expect(await entries()).toEqual([]);
});

it("keeps Jobs first under Activity when a module adds a page there", async () => {
  const mail = defineModule({
    name: "mail",
    options: Schema.Struct({}),
    permissions: { read: { label: "See lost letters" } },
    make: () =>
      Effect.succeed({
        studio: [
          group("activity", { label: "Mail" }, [
            screen("/mail/lost", { label: "Lost letters", permission: "read" }),
          ]),
        ],
      }),
  });
  const { member, operator } = await open(1, [{ module: mail, options: {} }]);
  expect(outline(await operator("studio/entries"))).toEqual([
    "/pages/kennel/dogs",
    { yard: ["/yard/gate"] },
    { activity: ["/activity/jobs", "/mail/lost"] },
    "/team",
  ]);
  expect(outline(await member("mail.read")("studio/entries"))).toEqual([
    { activity: ["/mail/lost"] },
  ]);
});

it("says what a member may do on a page, and counts only what they may open", async () => {
  const { member } = await open(7);
  const [seen] = await member("kennel.look")<readonly StudioEntry[]>("studio/entries");
  expect(seen).toMatchObject({
    label: { en: "Dogs", fr: "Chiens" },
    badge: true,
    filters: ["name"],
    sorts: [],
    can: { create: false, update: true, delete: false },
    actions: [{ name: "feed", record: false, input: {} }],
  });
  const [sold] = await member(
    "kennel.look",
    "kennel.sell",
    "kennel.walk",
  )<readonly StudioEntry[]>("studio/entries");
  expect(sold).toMatchObject({
    can: { create: true, delete: true },
    confirmDelete: "Its new owner gets an email.",
    empty: "Every dog has a home",
    actions: [
      { name: "walk", record: true, confirm: "The dog comes back tired." },
      { name: "feed" },
    ],
  });
  expect(await member("kennel.look")<Badges>("studio/badges")).toEqual({
    "/pages/kennel/dogs": 7,
  });
  expect(await member("garden.dig")<Badges>("studio/badges")).toEqual({});
});

it("pages a list, and sends staff only the fields it declares", async () => {
  const { member } = await open(5);
  const list = (query: Json) => member("kennel.look")<RowPage>("kennel/dogs.list", query);
  const first = await list({ limit: 3 });
  expect(first.items).toEqual([1, 2, 3].map((n) => ({ id: `dog-${n}`, name: `Dog ${n}` })));
  const rest = await list({ limit: 3, cursor: first.nextCursor });
  expect(rest.items.map(({ id }) => id)).toEqual(["dog-4", "dog-5"]);
  expect(rest.nextCursor).toBeNull();
  await expect(list({ where: { born: "2026-01-01" } })).rejects.toThrow('filter by "born"');
  await expect(list({ orderBy: { name: "asc" } })).rejects.toThrow('order by "name"');
  await expect(member("garden.dig")("garden/plants.list", {})).rejects.toThrow(
    "The list of plants returned 4000 rows. Return at most `limit` and a `nextCursor`.",
  );
});

it("checks what staff send against the page's fields before the module sees it", async () => {
  const { member } = await open();
  const staff = member("kennel.look", "kennel.sell", "kennel.walk");
  const create = (values: Json) =>
    staff<SaveResult>("kennel/dogs.create", { key: "add-1", values });
  expect(await create({ born: "soon", breed: "pug" })).toEqual({
    status: "invalid",
    errors: { name: "required", born: "invalid", breed: "invalid" },
  });
  expect(await create({ name: "Rex" })).toEqual({ status: "refused", message: "add-1: Rex" });
  const update = (changes: Json) =>
    staff<SaveResult>("kennel/dogs.update", { id: "dog-1", changes });
  expect(await update({ breed: "pug" })).toMatchObject({ errors: { breed: "invalid" } });
  expect(await update({ name: null })).toMatchObject({ errors: { name: "required" } });
  expect(await update({ born: null })).toMatchObject({ message: 'dog-1: {"born":null}' });
  const walk = (input: Json, row: JsonObject = { id: "dog-1" }) =>
    staff<ActionResult>("kennel/dogs.run.walk", { ...row, key: "run-1", input });
  expect(await walk({})).toEqual({ status: "done", message: "dog-1, 20 min" });
  expect(await walk({ minutes: "long" })).toMatchObject({ errors: { minutes: "invalid" } });
  await expect(walk({}, {})).rejects.toThrow("starts from a row");
  expect(await staff("kennel/dogs.run.feed", { key: "run-2", input: {} })).toEqual({
    status: "done",
  });
  await expect(member("kennel.look")("kennel/dogs.run.walk", {})).rejects.toThrow("Forbidden");
});

it("describes each permission in every language the module offers", async () => {
  const { release } = await open();
  expect(release.permissions).toContainEqual({
    id: "kennel.look",
    label: { en: "See the dogs", fr: "Voir les chiens" },
  });
  expect(release.permissions).toContainEqual({
    id: "kennel.walk",
    label: "Walk the dogs",
    needs: "kennel.look",
  });
});

it("counts what needs a person, and tells only the operator about the host's settings", async () => {
  const ferry = defineModule({
    name: "ferry",
    options: Schema.Struct({}),
    make: () =>
      Effect.succeed({
        health: Effect.succeed([
          { for: "staff", message: "One booking was never confirmed", open: "/inbox" },
          { for: "operator", message: "Set PAKSHI_FERRY_KEY to a new key." },
        ] as const),
      }),
  });
  const broken = defineModule({
    name: "broken",
    options: Schema.Struct({}),
    make: () => Effect.succeed({ health: Effect.fail(new Error("no such table")) }),
  });
  const { member, operator } = await open(2, [
    { module: ferry, options: {} },
    { module: broken, options: {} },
  ]);
  await env.DB.batch(
    ["ferry", "kitchen", "garden"].map((module) =>
      env.DB.prepare(
        `INSERT INTO jobs_failures VALUES (?1, ?1, 'send', '{}', 'failed', 3, 'Busy', '2026-12-24')`,
      ).bind(module),
    ),
  );
  const confirm = {
    module: "ferry",
    for: "staff",
    message: "One booking was never confirmed",
    open: "/inbox",
  };
  const jobs = {
    module: "jobs",
    for: "staff",
    message: { en: "Background jobs that failed: 3", fr: "Tâches en échec : 3" },
  };
  expect(await operator<readonly HealthProblem[]>("jobs/health")).toEqual([
    jobs,
    confirm,
    { module: "ferry", for: "operator", message: "Set PAKSHI_FERRY_KEY to a new key." },
    { module: "broken", for: "operator", message: "broken could not check itself. no such table" },
  ]);
  const staff = member("jobs.read");
  expect(await staff<readonly HealthProblem[]>("jobs/health")).toEqual([
    jobs,
    confirm,
    { module: "ferry", for: "operator" },
    { module: "broken", for: "operator" },
  ]);
  expect(await staff<Badges>("studio/badges")).toEqual({ "/activity/jobs": 6 });
});

/** A module that only reports on itself, with whatever `health` a careless author wrote. */
const reporting = (name: string, handlers: ModuleHandlers<never>) => ({
  module: defineModule({ name, options: Schema.Struct({}), make: () => Effect.succeed(handlers) }),
  options: {},
});

it.each<[string, NonNullable<ModuleHandlers["health"]>, string]>([
  ["fails without a reason", Effect.fail(new Error()), "careless could not check itself."],
  [
    "fails with a line break",
    Effect.fail(new Error("Bad reply\n")),
    "careless could not check itself. Bad reply",
  ],
  [
    "breaks",
    Effect.die(new TypeError("rows is undefined")),
    "careless could not check itself. rows is undefined",
  ],
  [
    "reports a problem without text",
    Effect.succeed([{ for: "staff", message: "" }]),
    expect.stringContaining("careless could not check itself."),
  ],
])("still lists every other problem when a module's check %s", async (_case, health, message) => {
  const leak = { for: "staff", message: "One bed is flooded" } as const;
  const { operator, member } = await open(3, [
    reporting("careless", { health }),
    reporting("pond", { health: Effect.succeed([leak]) }),
  ]);
  expect(await operator("jobs/health")).toEqual([
    { module: "careless", for: "operator", message },
    { module: "pond", ...leak },
  ]);
  expect(await member("jobs.read", "kennel.look")("studio/badges")).toEqual({
    "/pages/kennel/dogs": 3,
    "/activity/jobs": 2,
  });
});

it.each<[string, Effect.Effect<number, Error>]>([
  ["fails", Effect.fail(new Error("no such table"))],
  ["breaks", Effect.die(new TypeError("row is undefined"))],
  ["is not a number", Effect.succeed(Number.NaN)],
])("still shows every other count when one %s", async (_case, badge) => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const gate = screen("/gate", { label: "Gate", permission: null, badge });
  const { member } = await open(3, [reporting("careless", { studio: [gate] })]);
  expect(await member("kennel.look")("studio/badges")).toEqual({ "/pages/kennel/dogs": 3 });
  expect(log.mock.calls.join()).toContain("/gate");
  log.mockRestore();
});

const beds = (changes: Partial<PageDefinition<PageEntry["fields"], never>> = {}, name = "beds") =>
  page<PageEntry["fields"], never>(name, {
    label: "Beds",
    permission: null,
    fields: { name: fields.text() },
    list: () => Effect.succeed({ items: [], nextCursor: null }),
    ...changes,
  });
const water = action({ label: "Water", run: () => Effect.succeed({ status: "done" } as const) });
it.each([
  ["has no fields", beds({ fields: {} })],
  ["has a space at the end of its label", beds({ label: "Beds " })],
  ["has a name that no address can hold", beds({}, "beds/north")],
  ["has an action with such a name", beds({ actions: { "water/all": water } })],
  ["is in a group without a label", group("yard", { label: "" }, [beds()])],
])("refuses a release whose page %s, and names it", async (_case, entry) => {
  await expect(open(1, [reporting("garden", { studio: [entry] })])).rejects.toMatchObject({
    _tag: "InvalidRelease",
    message: expect.stringContaining(
      `Studio cannot show the ${entry.type} ${entry.name} of garden.`,
    ),
  });
});
