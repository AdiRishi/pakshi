import { type SiteDefinition, siteFormat } from "@repo/definition";
import type { InputOf, OperationsOf } from "@repo/module/contract";
import { ask, Database, type Staff } from "@repo/module/runtime";
import { openModules } from "@repo/testing/modules";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

import { files, type Medium, type Sight } from "../src/contract/index.ts";
import { Files, type Accepts, type FileOwner } from "../src/index.ts";
import {
  type FileAccounting,
  fileRoutes,
  filesLayer,
  filesModule,
  receivePart,
  withStoredBody,
} from "../src/runtime.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      FILES: R2Bucket;
      IMAGES: ImagesBinding;
    }
  }
}

const definition: SiteDefinition = {
  format: siteFormat,
  name: "Rare birds",
  timeZone: "Europe/London",
  languages: ["en"],
  collections: {},
  pages: {},
  secrets: [],
  handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
};

interface Person {
  readonly session?: string;
  readonly guest?: string;
  readonly staff?: Staff;
}

const callerOf = ({ session, guest, staff }: Person) => ({
  visitor: staff
    ? null
    : { session: session ?? null, guest: guest ?? null, preview: null, address: null },
  staff: staff ?? null,
});

/** Whoever asks here may read all pages. */
const all = { theirs: ["pages"], others: [] };

interface Before {
  /** The object of a site that ran before. */
  readonly inObject?: NonNullable<Parameters<typeof openModules>[0]["inObject"]>;
  /** Leaves the tables as the Runtime before the last migration made them. */
  readonly isEarlier?: boolean;
}

/** Starts the module with a real bucket. */
export async function openSite(
  accounting?: FileAccounting,
  { inObject, isEarlier = false }: Before = {},
) {
  const clock = { now: Date.parse("2027-05-01T10:00:00Z") };
  const unavailable = new Set<keyof R2Bucket>();
  const bucket = new Proxy(env.FILES, {
    get(real, name: keyof R2Bucket) {
      if (unavailable.has(name)) return () => Promise.reject(new Error("R2 unavailable"));
      const value: unknown = Reflect.get(real, name);
      return value instanceof Function ? value.bind(real) : value;
    },
  });
  const { prepare: _, migrations, ...earlier } = filesModule;
  const site = await openModules({
    definition,
    clock,
    ...(inObject && { inObject }),
    modules: [isEarlier ? { ...earlier, migrations: migrations.slice(0, -1) } : filesModule],
    layer: filesLayer({
      bucket,
      secret: Redacted.make("a secret of this site"),
      accounting,
    }),
  });
  const { context, during, runJob, serve, asking } = site;
  const web = HttpRouter.toWebHandler(
    Layer.merge(
      fileRoutes,
      HttpRouter.add(
        "PUT",
        "/staff/uploads/:id/:number",
        receivePart.pipe(
          Effect.provideContext(context),
          Effect.map(HttpServerResponse.jsonUnsafe),
          Effect.orDie,
        ),
      ),
    ).pipe(Layer.provide(Layer.succeedContext(context))),
    { disableLogger: true },
  );
  // As the Runtime Worker does it in front of the site's object.
  const open = serve(async (request, call) => {
    const waiting: Promise<unknown>[] = [];
    const ctx = { waitUntil: (work: Promise<unknown>) => waiting.push(work) };
    const response = await withStoredBody(
      { bucket, images: env.IMAGES, ctx },
      request,
      await web.handler(request, call),
    );
    await Promise.all(waiting);
    return response;
  });

  return {
    inObject: site.inObject,
    backUp: () => site.backUp([]),
    unavailable,
    setTime(when: string) {
      clock.now = Date.parse(when);
    },
    staff: (staff: Staff) => ({
      call: asking<OperationsOf<typeof files>>({ staff }),
      put: (id: string, part: Blob) =>
        open(
          new Request(`https://birds.example/staff/uploads/${id}/1`, { method: "PUT", body: part }),
          { staff },
        ),
    }),
    /** Somebody with a browser of their own. */
    browser: (person: Person) => ({
      save: (file: File, accepts: Accepts) =>
        during(Effect.flatMap(Files, (files) => files.save(file, accepts))),
      describe: async (id: string, access: "public" | "private") => {
        const found = await during(
          Effect.flatMap(Files, (files) => files.describe([id], { private: access === "private" })),
          callerOf(person),
        );
        return found.get(id);
      },
      open: (url: string, headers: Record<string, string> = {}) =>
        open(new Request(new URL(url, "https://birds.example"), { headers }), callerOf(person)),
    }),
    forget: (collection: string, ids: readonly string[]) =>
      during(Effect.flatMap(Files, (files) => files.forget(collection, ids))),
    erase: (collection: string, id: string) =>
      during(
        Effect.gen(function* () {
          const { sql, batch } = yield* Database;
          yield* batch(yield* (yield* Files).erase(collection, sql`SELECT ${id} AS id`));
        }),
      ),
    readBytes: (id: string) => during(Effect.flatMap(Files, (files) => files.readBytes(id))),
    findSame: (file: File, among: readonly string[]) =>
      during(Effect.flatMap(Files, (files) => files.findSame(file, among))),
    usersOf: (id: string) => during(Effect.flatMap(Files, (files) => files.usersOf([id]))),
    use: (owner: FileOwner, ids: readonly string[], addresses?: readonly string[]) =>
      during(
        Effect.gen(function* () {
          const { batch } = yield* Database;
          yield* batch((yield* Files).use(owner, ids, addresses));
        }),
      ),
    keep: (id: string, alt: Medium["alt"] = { en: "An owl" }) =>
      during(Effect.flatMap(Files, (files) => files.keep([{ id, alt }]))),
    open: (id: string, person: Person = {}) =>
      during(ask(files, "open", { id, sight: all }), callerOf(person)),
    list: (asked: Partial<InputOf<typeof files, "list">> = {}) =>
      during(
        ask(files, "list", {
          sight: all,
          kind: "all",
          show: "all",
          orderBy: "newest",
          cursor: null,
          search: null,
          ...asked,
        }),
      ),
    change: (id: string, name: string, alt: Medium["alt"]) =>
      during(ask(files, "change", { id, name, alt, focus: { x: 0.5, y: 0.5 } })),
    replace: (id: string, by: string, alt: Medium["alt"] = {}) =>
      during(ask(files, "replace", { id, by, alt })),
    bringBack: (id: string, former: string) => during(ask(files, "bring_back", { id, former })),
    delete: (ids: readonly string[], sight: Sight = all) =>
      during(ask(files, "delete", { ids, sight })),
    cleanUp: () => runJob("files.clean_up", {}),
  };
}
