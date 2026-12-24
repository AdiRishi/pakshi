import type { D1Database, RateLimit } from "@cloudflare/workers-types";
import { defineModule, Users, type Json, type RuntimeModule } from "@pakshi/runtime";
import { openRelease, type JobMessage, type ModuleEntry } from "@repo/runtime-context";
import { sql } from "drizzle-orm";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

/** Signs in anyone who sends a cookie. The cookie is their account ID. */
export const auth = defineModule({
  name: "auth",
  options: Schema.Struct({}),
  provides: [Users],
  layer: () =>
    Layer.succeed(Users, {
      current: (cookie) =>
        Effect.succeed({ id: cookie, name: cookie, email: cookie + "@walks.example" }),
      // Nobody has registered these people, so a search finds whoever a test could mean.
      exists: () => Effect.succeed(true),
      addressed: (text) => sql`SELECT ${text.split("@")[0]}`,
      find: (which) =>
        Effect.succeed(
          ("ids" in which ? which.ids : [which.search.split("@")[0] ?? ""]).map((id) => ({
            id,
            email: id + "@walks.example",
          })),
        ),
    }),
  make: () => Effect.succeed({}),
});

/** What outlives a release: its queue, its options, and what visitors have in their browsers. */
export interface Shared {
  readonly queue: JobMessage[];
  readonly guests: Map<string, string>;
  /** The options of each module in the live release. */
  readonly live: Map<string, ModuleEntry["options"]>;
}
export const shared = (): Shared => ({ queue: [], guests: new Map(), live: new Map() });

export interface Bindings {
  readonly db: D1Database;
  readonly files: Parameters<typeof openRelease>[0]["files"];
  readonly limiter: RateLimit;
  /** Needed to upload images. */
  readonly images?: Parameters<typeof openRelease>[0]["images"];
}

const noImages: Bindings["images"] = {
  input() {
    throw new Error("These modules resize no images.");
  },
};

export interface Settings {
  readonly modules: readonly (RuntimeModule | ModuleEntry)[];
  /** The operator's settings. */
  readonly secrets?: Readonly<Record<string, string>>;
  /** The names of the settings that the operator gives with this release. Leave it out to try none. */
  readonly given?: readonly string[];
  /** Runs without real providers, as a local site does. */
  readonly simulated?: boolean;
  /** The site's own code, by the name of the event or hook it handles. */
  readonly handlers?: Readonly<Record<string, (input: Json) => Promise<Json>>>;
}

/** Deploys a release with these modules and runs it as its visitors, staff and queue do. */
export const openModules = Effect.fnUntraced(function* (
  { db, files, limiter, images = noImages }: Bindings,
  { modules, secrets = {}, given, simulated = false, handlers = {} }: Settings,
  { queue, guests, live } = shared(),
) {
  const entries = modules.map((entry) =>
    "module" in entry ? entry : { module: entry, options: {} },
  );
  const release = yield* openRelease({
    db,
    files,
    limiter,
    images,
    moduleSecret: "one long secret for each environment",
    secrets,
    queue: {
      send: async (message) => void queue.push(message),
      sendBatch: async (messages) => void queue.push(...messages.map(({ body }) => body)),
    },
    environment: {
      id: "walks",
      siteOrigin: "https://walks.example",
      publicUrl: "https://staff.walks.example/",
      mode: simulated ? "simulated" : "live",
      release: null,
    },
    site: { handlers: Object.keys(handlers), schedules: [] },
    modules: entries,
  });
  const prepared = { hides: false, live: (name: string) => live.get(name), given: given ?? null };
  yield* release.prepare(prepared);
  live.clear();
  for (const { module, options } of entries) live.set(module.name, options);

  const during = Effect.fnUntraced(function* <A>(
    run: (visit: Parameters<typeof release.webhook>[1]) => Effect.Effect<A, Error>,
  ) {
    const later: Promise<unknown>[] = [];
    const result = yield* Effect.exit(
      run({
        waitUntil: (work) => void later.push(work),
        callSite: async (handler, input) => (await handlers[handler]?.(input)) ?? null,
      }),
    );
    yield* Effect.promise(() => Promise.all(later));
    return yield* result;
  });

  const invoke = <Result>(module: string, operation: string, input: Json, credentials = {}) =>
    during((visit) => release.invoke({ module, operation, input, credentials }, visit)).pipe(
      // SAFETY: The module encodes each result with the schema this contract type comes from.
      Effect.map((result) => result as Result),
    );
  /** Calls a module as the site's code does for a visitor, such as `user:kim` or `guest:harbour`. */
  const call = Effect.fnUntraced(function* <Result>(
    module: string,
    operation: string,
    who: string,
    input: Json,
  ) {
    const [kind, name = ""] = who.split(":");
    if (kind === "user") return yield* invoke<Result>(module, operation, input, { cookie: name });
    let guest = guests.get(name);
    if (!guest) {
      guest = yield* invoke<string>("guests", "issue", { credential: null });
      guests.set(name, guest);
    }
    return yield* invoke<Result>(module, operation, input, { guest });
  });

  const staff = <Result>(module: string, operation: string, input: Json) => {
    const found = release.findStaffOperation(`/api/${module}/${operation}`);
    if (!found?.run) throw new Error("Unknown staff operation.");
    const work = found.run(input);
    const member = { id: "priya", email: null, owner: false, permissions: [] };
    return during((visit) => release.runStaff(work, { ...visit, staff: member })).pipe(
      // SAFETY: The module encodes each result with the schema this contract type comes from.
      Effect.map((result) => result as Result),
    );
  };

  /** Downloads a list as staff do. */
  const download = (module: string, operation: string, query: Json) => {
    const found = release.findStaffOperation(`/api/${module}/${operation}`);
    if (!found?.raw) throw new Error("Unknown download.");
    const url = new URL("https://staff.walks.example/");
    url.searchParams.set("query", JSON.stringify(query));
    const work = found.raw(new Request(url));
    const member = { id: "priya", email: null, owner: false, permissions: [] };
    return during((visit) => release.runStaff(work, { ...visit, staff: member })).pipe(
      Effect.flatMap((file) => Effect.promise(() => file.text())),
    );
  };

  const deliver = (body: JobMessage, { attempts = 1, dead = false } = {}) =>
    during((visit) => release.deliver({ body, attempts, dead }, visit));
  /** Runs the queue. A failed job waits for the next call, as it would there. */
  const work = Effect.fnUntraced(function* () {
    const failed: JobMessage[] = [];
    for (let body = queue.shift(); body; body = queue.shift())
      if (!(yield* deliver(body))) failed.push(body);
    queue.push(...failed);
  });

  return {
    release,
    during,
    call,
    staff,
    download,
    deliver,
    work,
    /** Runs what is due by now as well. */
    drain: () => Effect.andThen(release.tick(), work()),
    /** Runs a schedule of one of the modules now. */
    runSchedule: (module: string, name: string) =>
      deliver({
        id: crypto.randomUUID(),
        module,
        name: "schedule:" + name,
        payload: { scheduledAt: new Date().toISOString(), manual: false },
      }),
  };
});
export type Modules = Effect.Success<ReturnType<typeof openModules>>;
