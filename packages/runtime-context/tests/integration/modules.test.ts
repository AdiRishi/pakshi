import {
  Caller,
  Files,
  defineModule,
  InvalidRelease,
  operation,
  Secrets,
  staffOperation,
  staffRequest,
  type RuntimeModule,
} from "@pakshi/runtime";
import { env } from "cloudflare:workers";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { expect, it } from "vitest";

import { openRelease } from "../../src/index.ts";

class Weather extends Context.Service<Weather, { readonly today: string }>()("weather/Weather") {}

const weather = defineModule({
  name: "weather",
  options: Schema.Struct({ today: Schema.NonEmptyString }),
  provides: [Weather],
  layer: (options) => Layer.succeed(Weather, options),
  make: () => Effect.succeed({}),
});

const walks = defineModule({
  name: "walks",
  options: Schema.Struct({}),
  needs: [Weather],
  permissions: { manage: { label: "Manage walks" } },
  make: Effect.fnUntraced(function* () {
    const { today } = yield* Weather;
    return {
      site: {
        forecast: operation(Schema.Struct({ town: Schema.String }), Schema.String, ({ town }) =>
          Effect.succeed(`${town}: ${today}`),
        ),
      },
      staff: {
        cancel: staffOperation({
          permission: "manage",
          input: Schema.Null,
          output: Schema.String,
          run: Effect.fnUntraced(function* () {
            const { staff } = yield* Caller;
            return `Cancelled by ${staff?.id}`;
          }),
        }),
      },
    };
  }),
});

const guides = defineModule({
  name: "guides",
  options: Schema.Struct({}),
  permissions: { publish: { label: "Publish guides", includes: ["walks.manage"] } },
  make: () => Effect.succeed({}),
});

type Entries = readonly (readonly [RuntimeModule, Record<string, string>?])[];

const open = (...entries: Entries) =>
  Effect.runPromise(
    openRelease({
      db: env.DB,
      queue: env.JOBS,
      files: env.FILES,
      limiter: env.LIMITER,
      images: env.IMAGES,
      moduleSecret: "one long secret for each environment",
      secrets: { PAKSHI_SHED_KEY: "oak", PAKSHI_BARN_KEY: "elm" },
      environment: {
        id: "walks",
        siteOrigin: "https://walks.example",
        publicUrl: "https://staff.example/",
        mode: "live",
        preview: false,
        release: null,
      },
      site: { handlers: [], schedules: [] },
      modules: entries.map(([module, options = {}]) => ({ module, options })),
    }),
  );

const visit = { waitUntil: () => {}, callSite: null };
const priya = { id: "priya", email: null, owner: false, permissions: [] };

it("starts a module after the one it needs, whatever order the site lists them in", async () => {
  const release = await open([walks], [weather, { today: "Rain" }]);
  const forecast = { module: "walks", operation: "forecast", input: { town: "Rye" } };
  expect(await Effect.runPromise(release.invoke(forecast, visit))).toBe("Rye: Rain");
});

it("opens a staff operation to its own permission and to one that includes it", async () => {
  const release = await open([walks], [weather, { today: "Rain" }], [guides]);
  const cancel = release.findStaffOperation("/api/walks/cancel");
  expect(cancel?.permissions).toEqual(["walks.manage", "guides.publish"]);
  const cancelled =
    cancel?.run &&
    Effect.runPromise(release.runStaff(cancel.run(null), { ...visit, staff: priya }));
  expect(await cancelled).toBe("Cancelled by priya");
  // Visitors call this one, so staff routes must not reach it.
  expect(release.findStaffOperation("/api/walks/forecast")).toBeNull();
});

/** Modules that differ only in name, to show what each may reach. */
const store = (name: string) =>
  defineModule({
    name,
    options: Schema.Struct({}),
    permissions: { read: { label: "Read" } },
    make: Effect.fnUntraced(function* () {
      const files = yield* Files;
      const secrets = yield* Secrets;
      const setting = yield* secrets.get("KEY", Schema.NonEmptyString, "the key of the store");
      return {
        site: {
          setting: operation(Schema.Null, Schema.String, () => Effect.succeed(setting)),
          key: operation(Schema.String, Schema.String, secrets.key),
        },
        staffHttp: {
          note: staffRequest({
            permission: "read",
            run: Effect.fnUntraced(function* (request) {
              if (request.method === "PUT")
                yield* files.put("note", yield* Effect.promise(() => request.bytes()));
              const note = yield* files.get("note");
              return new Response(note?.body ?? "Nothing here");
            }),
          }),
        },
      };
    }),
  });

it("keeps the files, settings and keys of each module apart", async () => {
  const release = await open([store("shed")], [store("barn")]);
  const ask = (module: string, name: string, input: string | null) =>
    Effect.runPromise(release.invoke({ module, operation: name, input }, visit));
  expect(await ask("shed", "setting", null)).toBe("oak");
  expect(await ask("barn", "setting", null)).toBe("elm");

  const signing = await ask("shed", "key", "signing");
  const others = [await ask("shed", "key", "sealing"), await ask("barn", "key", "signing")];
  expect(new Set([signing, ...others]).size).toBe(3);
  const again = await open([store("shed")]);
  const key = { module: "shed", operation: "key", input: "signing" };
  expect(await Effect.runPromise(again.invoke(key, visit))).toBe(signing);

  const note = async (module: string, method: string, body: string | null = null) => {
    const path = `/api/${module}/note`;
    const found = release.findStaffOperation(path);
    if (!found?.raw) throw new Error("Unknown staff request.");
    const request = new Request("https://staff" + path, { method, body });
    const response = release.runStaff(found.raw(request), { ...visit, staff: priya });
    return (await Effect.runPromise(response)).text();
  };
  expect(await note("shed", "PUT", "rake")).toBe("rake");
  expect(await note("barn", "GET")).toBe("Nothing here");
});

it.each<{ problem: string; entries: Entries; message: string }>([
  {
    problem: "missing module",
    entries: [[walks]],
    message: "walks needs Weather. Add the weather module",
  },
  {
    problem: "pair that would share tables and settings",
    entries: [[store("shed")], [store("sh-ed")]],
    message: "The shed and sh-ed modules would share the shed_ tables",
  },
])("refuses a release with a $problem", async ({ entries, message }) => {
  const error = await open(...entries).catch((cause: unknown) => cause);
  expect(error).toBeInstanceOf(InvalidRelease);
  expect(String(error)).toContain(message);
});

it("limits a visitor by their IPv6 network, under each name apart", async () => {
  const release = await open([walks], [weather, { today: "Rain" }]);
  const limit = (name: string, address: string) =>
    Effect.runPromise(
      release.invoke(
        { module: "limits", operation: "allow", input: { name }, credentials: { address } },
        visit,
      ),
    );
  const answers = [];
  for (let call = 0; call < 21; call++) answers.push(await limit("book", "2001:db8::" + call));
  expect(answers).toEqual([...Array(20).fill(true), false]);
  expect(await limit("cancel", "2001:db8::1")).toBe(true);
  expect(await limit("book", "2001:db8:0:1::1")).toBe(true);
});

const gallery = (requiredFiles: string) =>
  defineModule({
    name: "gallery",
    options: Schema.Struct({}),
    migrations: [["CREATE TABLE gallery_photos (file TEXT PRIMARY KEY, sold INTEGER) STRICT"]],
    requiredFiles,
    make: () => Effect.succeed({}),
  });

it("keeps the query for a module's files beside its rows, for a backup to run", async () => {
  const prepare = async (module: RuntimeModule) =>
    Effect.runPromise((await open([module])).prepare({ hides: false }));
  const saved = async () =>
    (await env.DB.prepare("SELECT module, query FROM runtime_files").all()).results;
  const unsold = "SELECT file FROM gallery_photos WHERE sold = 0";
  await prepare(gallery(unsold));
  expect(await saved()).toEqual([{ module: "gallery", query: unsold }]);
  await expect(prepare(gallery("SELECT name FROM gallery_photos"))).rejects.toThrow(
    "The requiredFiles query of gallery does not work.",
  );
});

it("refuses a module that mixes the tables a backup keeps with those it leaves out", () => {
  const vault = (migrations: string, privateMigrations: string) => () =>
    defineModule({
      name: "vault",
      options: Schema.Struct({}),
      migrations: [[migrations]],
      privateMigrations: [[privateMigrations]],
      make: () => Effect.succeed({}),
    });
  const items = "CREATE TABLE vault_items (id TEXT PRIMARY KEY)";
  const codes = "CREATE TABLE vault_private_codes (id TEXT REFERENCES vault_items (id))";
  expect(vault(items, codes)).not.toThrow();
  expect(vault(codes, codes)).toThrow("privateMigrations");
  expect(vault(items, items)).toThrow("not vault_");
  const kept = "ALTER TABLE vault_private_codes RENAME TO vault_codes";
  expect(vault(items, kept)).toThrow("not vault_");
});
