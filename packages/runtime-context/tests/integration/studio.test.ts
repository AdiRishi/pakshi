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
  type RuntimeModule,
} from "@pakshi/runtime";
import type {
  ActionResult,
  Badges,
  HealthProblem,
  RowPage,
  SaveResult,
  StudioEntry,
} from "@repo/studio-contract/site";
import { env } from "cloudflare:workers";
import { sql } from "drizzle-orm";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { expect, it } from "vitest";

import { openRelease } from "../../src/index.ts";

/** How many rows each reading of the list of dogs asked for. */
const read: number[] = [];

const kennel = defineModule({
  name: "kennel",
  options: Schema.Struct({ dogs: Schema.Int }),
  permissions: {
    look: { label: "See the dogs" },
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
          label: "Dogs",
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
          list: pageByOffset(({ limit, offset }) =>
            Effect.sync(() => {
              read.push(limit);
              return all.slice(offset, offset + limit);
            }),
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
        group("yard", { label: "Yard" }, [
          screen("/yard/beds", { label: "Beds", permission: "dig" }),
        ]),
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
  const exportDogs = () => {
    const query = JSON.stringify({ language: "en", timeZone: "UTC" });
    const found = release.findStaffOperation("/api/kennel/dogs.export");
    if (!found?.raw) throw new Error("Unknown download.");
    const url = `https://staff.example/?query=${encodeURIComponent(query)}`;
    const staff = { id: "mara", email: null, owner: false, permissions: [] };
    return Effect.runPromise(
      release.runStaff(found.raw(new Request(url)), { waitUntil: () => {}, callSite: null, staff }),
    );
  };
  return {
    exportDogs,
    member: (...permissions: string[]) => as("mara", permissions),
    operator: as("operator", []),
  };
}

const addresses = (entries: readonly StudioEntry[]) =>
  entries.flatMap((entry) =>
    entry.type === "group" ? entry.entries.map(({ address }) => address) : entry.address,
  );

it("offers and counts for each member only what their permissions open", async () => {
  const { member } = await open(7);
  const looking = member("kennel.look");
  const seen = await looking<readonly StudioEntry[]>("studio/entries");
  expect(addresses(seen)).toEqual(["/pages/kennel/dogs"]);
  expect(seen[0]).toMatchObject({
    can: { create: false, update: true, delete: false },
    actions: [{ name: "feed" }],
  });
  expect(await looking<Badges>("studio/badges")).toEqual({ "/pages/kennel/dogs": 7 });

  const digging = member("garden.dig");
  expect(addresses(await digging("studio/entries"))).toEqual(["/yard/beds"]);
  expect(await digging<Badges>("studio/badges")).toEqual({});
});

it("pages a list, and sends staff only the fields it declares", async () => {
  const { member } = await open(5);
  const list = (query: Json) => member("kennel.look")<RowPage>("kennel/dogs.list", query);
  const first = await list({ limit: 3 });
  expect(first.items).toEqual([1, 2, 3].map((n) => ({ id: `dog-${n}`, name: `Dog ${n}` })));
  const rest = await list({ limit: 3, cursor: first.nextCursor });
  expect(rest.items.map(({ id }) => id)).toEqual(["dog-4", "dog-5"]);
  expect(rest.nextCursor).toBeNull();
});

it("reads a long list for a file only as fast as the browser takes it", async () => {
  const { exportDogs } = await open(10_000);
  read.length = 0;
  const file = await exportDogs();
  const reader = file.body?.pipeThrough(new TextDecoderStream()).getReader();
  await reader?.read();
  const early = read.length;
  const chunks: string[] = [];
  for (let part = await reader?.read(); part && !part.done; part = await reader?.read())
    chunks.push(part.value);
  expect(early).toBeLessThan(5);
  expect(read.length).toBeGreaterThan(early);
  expect(Math.max(...read)).toBeLessThan(1_000);
  const lines = chunks.join("").trimEnd().split("\r\n");
  expect(new Set(lines).size).toBe(10_000);
  expect(lines.at(-1)).toBe('"Dog 10000",,,"dog-10000"');
  expect(chunks.join("")).not.toContain("secret");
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
  const walk = (input: Json) =>
    staff<ActionResult>("kennel/dogs.run.walk", { id: "dog-1", key: "run-1", input });
  expect(await walk({ minutes: "long" })).toMatchObject({ errors: { minutes: "invalid" } });
  expect(await walk({})).toEqual({ status: "done", message: "dog-1, 20 min" });
  await expect(member("kennel.look")("kennel/dogs.run.walk", {})).rejects.toThrow("Forbidden");
});

it("lists what needs a person, and tells only the operator about the host's settings", async () => {
  const reporting = (name: string, health: NonNullable<ModuleHandlers["health"]>) => ({
    module: defineModule({
      name,
      options: Schema.Struct({}),
      make: () => Effect.succeed({ health }),
    }),
    options: {},
  });
  const confirm = { for: "staff", message: "One booking was never confirmed" } as const;
  const { member, operator } = await open(2, [
    reporting("ferry", Effect.succeed([confirm, { for: "operator", message: "Set the key." }])),
    reporting("broken", Effect.fail(new Error("no such table"))),
  ]);
  expect(await operator<readonly HealthProblem[]>("jobs/health")).toEqual([
    { module: "ferry", ...confirm },
    { module: "ferry", for: "operator", message: "Set the key." },
    { module: "broken", for: "operator", message: "broken could not check itself. no such table" },
  ]);
  expect(await member("jobs.read")<readonly HealthProblem[]>("jobs/health")).toEqual([
    { module: "ferry", ...confirm },
    { module: "ferry", for: "operator" },
    { module: "broken", for: "operator" },
  ]);
});
