import {
  Caller,
  Files,
  Limiter,
  Secrets,
  defineModule,
  InvalidRelease,
  Invocation,
  operation,
  Staff,
  staffOperation,
  staffRequest,
  Users,
  type RuntimeModule,
  type Json,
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
        whoami: operation(
          Schema.Null,
          Schema.Struct({ user: Schema.NullOr(Schema.String), guest: Schema.Boolean }),
          Effect.fnUntraced(function* () {
            const { user, guest } = yield* Caller;
            return { user: (yield* user)?.id ?? null, guest: (yield* guest) !== null };
          }),
        ),
        broken: operation(Schema.Null, Schema.Null, () => Effect.fail(new Error("Out of order"))),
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
      webhooks: {
        rain: (request) =>
          Effect.promise(async () => new Response("Heard " + (await request.text()))),
      },
    };
  }),
});

const auth = defineModule({
  name: "auth",
  options: Schema.Struct({}),
  provides: [Users],
  layer: () =>
    Layer.succeed(Users, {
      current: (cookie) =>
        Effect.succeed(
          cookie === "session=mara"
            ? { id: "mara", name: "Mara", email: "mara@example.com" }
            : null,
        ),
      exists: (id) => Effect.succeed(id === "mara"),
    }),
  make: () => Effect.succeed({}),
});

type Entries = readonly (readonly [RuntimeModule, Record<string, string>?])[];

const open = (...entries: Entries) => openIn("live", ...entries);

const openIn = (mode: "live" | "simulated", ...entries: Entries) => openWith({ mode }, ...entries);

interface Host {
  readonly mode?: "live" | "simulated";
  readonly moduleSecret?: string;
}

const openWith = (
  { mode = "live", moduleSecret = "one long secret for each environment" }: Host,
  ...entries: Entries
) =>
  Effect.runPromise(
    openRelease({
      db: env.DB,
      queue: env.JOBS,
      files: env.FILES,
      limiter: env.LIMITER,
      images: env.IMAGES,
      moduleSecret,
      secrets: { PAKSHI_SHED_KEY: "oak", PAKSHI_WEATHER_KEY: "private" },
      environment: {
        id: "walks",
        siteOrigin: "https://walks.example",
        publicUrl: "https://staff.example/",
        mode,
        preview: false,
        release: null,
      },
      site: { handlers: [], schedules: [] },
      modules: entries.map(([module, options = {}]) => ({ module, options })),
    }),
  );

const visit = { waitUntil: () => {}, callSite: null };

it("starts a module after the one it needs, whatever order the site lists them in", async () => {
  const release = await open([walks], [weather, { today: "Rain" }]);
  expect(
    await Effect.runPromise(
      release.invoke({ module: "walks", operation: "forecast", input: { town: "Rye" } }, visit),
    ),
  ).toBe("Rye: Rain");
  expect(release.permissions).toContainEqual({ id: "walks.manage", label: "Manage walks" });
});

const guides = defineModule({
  name: "guides",
  options: Schema.Struct({}),
  permissions: { publish: { label: "Publish guides", includes: ["walks.manage"] } },
  make: Effect.fnUntraced(function* () {
    const { allows } = yield* Staff;
    return {
      site: {
        approved: operation(Schema.String, Schema.Boolean, (member) => allows(member, "publish")),
      },
    };
  }),
});

it("asks the host whether a member still holds the module's own permission", async () => {
  const release = await open([guides]);
  const approved = (member: string, from: Parameters<typeof release.invoke>[1]) =>
    Effect.runPromise(
      release.invoke({ module: "guides", operation: "approved", input: member }, from),
    );
  const allows = async (member: string, permission: string) =>
    member === "ada" && permission === "guides.publish";
  expect(await approved("ada", { ...visit, allows })).toBe(true);
  expect(await approved("lee", { ...visit, allows })).toBe(false);
  await expect(approved("ada", visit)).rejects.toThrow("cannot check");
});

it("opens an operation to a permission of another module that includes it", async () => {
  const release = await open([walks], [weather, { today: "Rain" }], [guides]);
  const found = release.findStaffOperation("/api/walks/cancel");
  expect(found?.permissions).toEqual(["walks.manage", "guides.publish"]);
});

it.each(["", "a".repeat(31)])(
  "refuses to open a release with the module secret %j",
  async (moduleSecret) => {
    await expect(openWith({ moduleSecret })).rejects.toThrow(/module secret/u);
  },
);

class First extends Context.Service<First, object>()("first/First") {}
class Second extends Context.Service<Second, object>()("second/Second") {}
const loop = [
  defineModule({
    name: "first",
    options: Schema.Struct({}),
    needs: [Second],
    provides: [First],
    layer: () => Layer.succeed(First, {}),
    make: () => Effect.succeed({}),
  }),
  defineModule({
    name: "second",
    options: Schema.Struct({}),
    needs: [First],
    provides: [Second],
    layer: () => Layer.succeed(Second, {}),
    make: () => Effect.succeed({}),
  }),
] as const;

/** Two modules that differ only in name, to show what each may reach. */
const store = (name: string) =>
  defineModule({
    name,
    options: Schema.Struct({}),
    permissions: { read: { label: "Read" }, write: { label: "Write" } },
    make: Effect.fnUntraced(function* () {
      const files = yield* Files;
      const limiter = yield* Limiter;
      const key = yield* (yield* Secrets).get("KEY", Schema.NonEmptyString, "the shed's key");
      return {
        site: {
          key: operation(Schema.Null, Schema.String, () => Effect.succeed(key)),
          allow: operation(Schema.String, Schema.Boolean, limiter.allow),
          knock: operation(
            Schema.Null,
            Schema.Boolean,
            Effect.fnUntraced(function* () {
              const { address } = yield* Caller;
              return yield* limiter.allow(`knock:${address}`);
            }),
          ),
        },
        staffHttp: {
          note: staffRequest({
            permission: ["read", "write"],
            run: Effect.fnUntraced(function* (request) {
              if (request.method === "DELETE") yield* files.delete(["note"]);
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

it.each<{ problem: string; entries: Entries; message: string }>([
  {
    problem: "missing dependency",
    entries: [[walks]],
    message: "walks needs Weather. Add the weather module to modules in pakshi.config.ts.",
  },
  {
    problem: "missing service of a third-party module",
    entries: [[loop[0]]],
    message: "first needs Second. Add the second module",
  },
  {
    problem: "cycle",
    entries: [[loop[0]], [loop[1]]],
    message: "first needs second needs first. Remove one of these modules.",
  },
  {
    problem: "duplicate",
    entries: [
      [weather, { today: "Sun" }],
      [weather, { today: "Rain" }],
    ],
    message: "Add the weather module only once.",
  },
  {
    problem: "clash between two names that need the same tables and settings",
    entries: [[store("shed")], [store("sh-ed")]],
    message:
      "The shed and sh-ed modules would share the shed_ tables and the PAKSHI_SHED_ settings. Remove one of them.",
  },
  {
    problem: "invalid settings",
    entries: [[weather, { tomorrow: "Sun", today: "Rain" }]],
    message: "Invalid weather settings. tomorrow: Unknown property. Accepted: today.",
  },
])("explains a $problem before anything starts", async ({ entries, message }) => {
  const error = await open(...entries).catch((cause: unknown) => cause);
  expect(error).toBeInstanceOf(InvalidRelease);
  expect(String(error)).toContain(message);
});

it("resolves the signed-in user only through Auth, and a guest by their credential", async () => {
  const whoami = async (release: Awaited<ReturnType<typeof open>>, guest?: string) =>
    Effect.runPromise(
      release.invoke(
        {
          module: "walks",
          operation: "whoami",
          input: null,
          credentials: { cookie: "session=mara", guest },
        },
        visit,
      ),
    );
  const site = await open([walks], [weather, { today: "Rain" }], [auth]);
  await Effect.runPromise(site.prepare({ hides: false }));
  const issued = await Effect.runPromise(
    site.invoke({ module: "guests", operation: "issue", input: { credential: null } }, visit),
  );
  const credential = Schema.decodeUnknownSync(Schema.String)(issued);
  expect(await whoami(site, credential)).toEqual({ user: "mara", guest: true });
  expect(await whoami(site, crypto.randomUUID())).toEqual({ user: "mara", guest: false });
  const guestsOnly = await open([walks], [weather, { today: "Rain" }]);
  expect(await whoami(guestsOnly, credential)).toEqual({ user: null, guest: true });
});

it("lets site code count one visitor under each name, and never without an address", async () => {
  const release = await open([walks], [weather, { today: "Rain" }]);
  const limit = (name: string, address?: string) =>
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
  await expect(limit("book")).rejects.toThrow(/site\.limit\("book"\) needs the visitor's address/u);
});

it("finds staff operations and webhooks by the module that declares them", async () => {
  const release = await open([walks], [weather, { today: "Rain" }]);
  const cancel = release.findStaffOperation("/api/walks/cancel");
  expect(cancel?.permissions).toEqual(["walks.manage"]);
  expect(
    cancel?.run &&
      (await Effect.runPromise(
        release.runStaff(cancel.run(null), {
          ...visit,
          staff: { id: "priya", email: null, owner: false, permissions: [] },
        }),
      )),
  ).toBe("Cancelled by priya");
  for (const path of ["/api/walks/forecast", "/api/walks/constructor", "/api/walks/cancel/now"])
    expect(release.findStaffOperation(path)).toBeNull();

  const post = (path: string) =>
    Effect.runPromise(
      release.webhook(
        new Request("https://runtime" + path, { method: "POST", body: "rain" }),
        visit,
      ),
    );
  expect(await (await post("/webhooks/walks/rain")).text()).toBe("Heard rain");
  expect((await post("/webhooks/walks/snow")).status).toBe(404);
  expect((await post("/webhooks/weather/rain")).status).toBe(404);
});

it("names an unknown operation or a wrong input for the site's author", async () => {
  const release = await open([walks], [weather, { today: "Rain" }]);
  const invoke = (operation: string, input: Json) =>
    Effect.runPromise(release.invoke({ module: "walks", operation, input }, visit));
  await expect(invoke("cancel", null)).rejects.toThrow("This site has no walks.cancel operation.");
  await expect(invoke("forecast", { town: 4 })).rejects.toThrow("town: Expected string");
  await expect(invoke("forecast", { city: "Rye" })).rejects.toThrow(
    "city: Unknown property. Accepted: town.\ntown: Missing key",
  );
  await expect(invoke("broken", null)).rejects.toThrow("Out of order");
});

it("runs work added by follow-up work, and refuses work added once everything has finished", async () => {
  const ran: string[] = [];
  let kept: Invocation["Service"]["after"] = () => {};
  const bells = defineModule({
    name: "bells",
    options: Schema.Struct({}),
    make: () =>
      Effect.succeed({
        site: {
          ring: operation(
            Schema.Null,
            Schema.Null,
            Effect.fnUntraced(function* () {
              const { after } = yield* Invocation;
              kept = after;
              const note = (name: string) => Effect.sync(() => void ran.push(name));
              after(
                Effect.gen(function* () {
                  after(note("last"));
                  yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 5)));
                  yield* note("first");
                }),
              );
              return null;
            }),
          ),
        },
      }),
  });
  const release = await open([bells]);
  const work: Promise<unknown>[] = [];
  const arrival = { waitUntil: (task: Promise<unknown>) => void work.push(task), callSite: null };
  await Effect.runPromise(
    release.invoke({ module: "bells", operation: "ring", input: null }, arrival),
  );
  expect(ran).toEqual([]);
  await Promise.all(work);
  expect(ran).toEqual(["first", "last"]);
  expect(() => kept(Effect.void)).toThrow("already finished");
});

it("passes a raw staff request to its module, whose files no other module can reach", async () => {
  const [shed, barn] = await Promise.all([open([store("shed")]), open([store("weather")])]);
  const note = async (release: typeof shed, name: string, method: string, body?: string) => {
    const found = release.findStaffOperation(`/api/${name}/note`);
    if (!found?.raw) throw new Error("Unknown staff request.");
    expect(found.permissions).toEqual([`${name}.read`, `${name}.write`]);
    const request = new Request("https://staff/api/" + name, { method, body: body ?? null });
    const staff = { id: "priya", email: null, owner: false, permissions: [] };
    const response = await Effect.runPromise(
      release.runStaff(found.raw(request), { ...visit, staff }),
    );
    return response.text();
  };
  expect(await note(shed, "shed", "PUT", "rake")).toBe("rake");
  expect(await note(barn, "weather", "GET")).toBe("Nothing here");
  await note(barn, "weather", "DELETE");
  expect(await note(shed, "shed", "GET")).toBe("rake");
});

it("gives a module its own settings and names the one that is missing", async () => {
  const shed = await open([store("shed")]);
  const key = { module: "shed", operation: "key", input: null };
  expect(await Effect.runPromise(shed.invoke(key, visit))).toBe("oak");
  await expect(open([store("garden-shed")])).rejects.toThrow(
    "Set PAKSHI_GARDENSHED_KEY to the shed's key.",
  );
  await expect(openIn("simulated", [store("shed")])).rejects.toThrow(
    "shed cannot read PAKSHI_SHED_KEY, because a simulated environment has no operator settings.",
  );
});

it("counts each key of each module apart", async () => {
  const [shed, barn] = await Promise.all([open([store("shed")]), open([store("weather")])]);
  const allow = (release: typeof shed, module: string, input: string) =>
    Effect.runPromise(release.invoke({ module, operation: "allow", input }, visit));
  const answers = [];
  for (let i = 0; i < 40; i++) answers.push(await allow(shed, "shed", "ada"));
  expect(answers[0]).toBe(true);
  expect(answers.at(-1)).toBe(false);
  expect(await allow(shed, "shed", "grace")).toBe(true);
  expect(await allow(barn, "weather", "ada")).toBe(true);
});

it("limits an IPv6 visitor by their network, because they choose the rest of the address", async () => {
  const shed = await open([store("shed")]);
  const knock = (address: string) =>
    Effect.runPromise(
      shed.invoke(
        { module: "shed", operation: "knock", input: null, credentials: { address } },
        visit,
      ),
    );
  const answers = [];
  for (let i = 1; i <= 40; i++) answers.push(await knock(`2001:db8:0:7:${i.toString(16)}::1`));
  expect(answers[0]).toBe(true);
  expect(answers.at(-1)).toBe(false);
  expect(await knock("2001:DB8::7:0:0:0:9")).toBe(false);
  expect(await knock("2001:db8:0:8::1")).toBe(true);

  for (let i = 0; i < 40; i++) await knock("198.51.100.4");
  expect(await knock("198.51.100.4")).toBe(false);
  expect(await knock("::ffff:198.51.100.4")).toBe(false);
  expect(await knock("::ffff:198.51.100.5")).toBe(true);
  expect(await knock("198.51.100.6")).toBe(true);
});

const gallery = (requiredFiles?: string) =>
  defineModule({
    name: "gallery",
    options: Schema.Struct({}),
    migrations: [["CREATE TABLE gallery_photos (file TEXT PRIMARY KEY, sold INTEGER) STRICT"]],
    ...(requiredFiles !== undefined && { requiredFiles }),
    make: () => Effect.succeed({}),
  });

it("keeps the query for a module's files beside its rows, for a backup to run", async () => {
  const prepare = async (module: RuntimeModule) =>
    Effect.runPromise((await open([module])).prepare({ hides: false }));
  const saved = async () =>
    (await env.DB.prepare("SELECT module, query FROM runtime_files").all()).results;
  const unsold = "SELECT file FROM gallery_photos WHERE sold = 0";
  await prepare(gallery("SELECT file FROM gallery_photos"));
  await prepare(gallery(unsold));
  expect(await saved()).toEqual([{ module: "gallery", query: unsold }]);
  await expect(prepare(gallery("SELECT name FROM gallery_photos"))).rejects.toThrow(
    "The requiredFiles query of gallery does not work.",
  );
  expect(await saved()).toEqual([{ module: "gallery", query: unsold }]);
  await prepare(gallery());
  expect(await saved()).toEqual([]);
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
  const trigger = `CREATE TRIGGER vault_lock AFTER UPDATE ON vault_items
    BEGIN DELETE FROM vault_private_codes; END`;
  expect(vault(items, codes)).not.toThrow();
  expect(vault(items, trigger)).not.toThrow();
  expect(vault(codes, codes)).toThrow("privateMigrations");
  for (const statement of [
    items,
    "INSERT INTO vault_private_codes SELECT id FROM vault_items",
    "ALTER TABLE vault_private_codes RENAME TO vault_codes",
    "CREATE TRIGGER vault_lock AFTER UPDATE ON vault_items BEGIN DELETE FROM vault_items; END",
  ])
    expect(vault(items, statement)).toThrow("not vault_");
});

const vault = (name: string) =>
  defineModule({
    name,
    options: Schema.Struct({}),
    make: Effect.fnUntraced(function* () {
      const secrets = yield* Secrets;
      return {
        site: {
          key: operation(Schema.String, Schema.String, secrets.key),
        },
      };
    }),
  });

it("makes a lasting key for each name, module and environment", async () => {
  const key = async (host: Host, module: string, name: string) => {
    const release = await openWith(host, [vault(module)]);
    return Effect.runPromise(release.invoke({ module, operation: "key", input: name }, visit));
  };
  const signing = await key({}, "vault", "signing");
  expect(signing).toMatch(/^[0-9a-f]{64}$/u);
  expect(await key({ mode: "simulated" }, "vault", "signing")).toBe(signing);
  const others = await Promise.all([
    key({}, "vault", "sealing"),
    key({}, "safe", "signing"),
    key({ moduleSecret: "the long secret of another environment" }, "vault", "signing"),
  ]);
  expect(new Set([signing, ...others]).size).toBe(4);
});
