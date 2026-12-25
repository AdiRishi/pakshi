import type { SiteDefinition } from "@repo/definition";
import { Call, Database, Jobs, type Staff } from "@repo/runtime";
import { dispatcherOf, jobMigrations, migrate, releaseMigrations } from "@repo/runtime/host";
import { env } from "cloudflare:workers";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

import { Files, type Accepts, type FileOwner } from "../src/index.ts";
import { fileRoutes, filesLayer, filesModule } from "../src/runtime/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      FILES: R2Bucket;
      IMAGES: ImagesBinding;
    }
  }
}

const definition: SiteDefinition = {
  format: 1,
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

const callOf = ({ session, guest, staff }: Person) =>
  Call.of({
    release: { number: 1, definition },
    extension: null,
    files: [],
    visitor: staff
      ? null
      : { session: session ?? null, guest: guest ?? null, preview: null, address: null },
    staff: staff ?? null,
    run: null,
    rememberGuest: () => undefined,
    after: () => undefined,
  });

/** Starts the module with a real database and a real bucket. */
export async function openSite() {
  const app = filesLayer({
    bucket: env.FILES,
    images: env.IMAGES,
    secret: Redacted.make("a secret of this site"),
  }).pipe(
    Layer.provideMerge(Jobs.layer({ sendBatch: async () => undefined })),
    Layer.provideMerge(Database.layer(env.DB)),
  );
  const context = await Effect.runPromise(Effect.scoped(Layer.build(app)));
  const services = Layer.succeedContext(context);
  const run = <A, E>(
    effect: Effect.Effect<A, E, Call | Context.Service.Identifier<typeof Files> | Database>,
    person: Person = {},
  ) =>
    Effect.runPromise(
      effect.pipe(Effect.provideService(Call, callOf(person)), Effect.provide(context)),
    );

  await run(
    migrate([
      { module: "releases", migrations: releaseMigrations },
      { module: "jobs", migrations: jobMigrations },
      { module: "files", migrations: filesModule.migrations },
    ]),
  );
  const web = HttpRouter.toWebHandler(fileRoutes.pipe(Layer.provide(services)), {
    disableLogger: true,
  });
  const jobs = dispatcherOf([filesModule.jobs!]);

  return {
    /** Somebody with a browser of their own. */
    browser: (person: Person) => ({
      save: (file: File, accepts: Accepts) =>
        run(Effect.flatMap(Files, (files) => files.save(file, accepts))),
      describe: async (id: string, access: "public" | "private") => {
        const found = await run(
          Effect.flatMap(Files, (files) => files.describe([id], { private: access === "private" })),
          person,
        );
        return found.get(id);
      },
      open: (url: string, headers: Record<string, string> = {}) =>
        web.handler(
          new Request(new URL(url, "https://birds.example"), { headers }),
          Context.make(Call, callOf(person)),
        ),
    }),
    forget: (collection: string, ids: readonly string[]) =>
      run(Effect.flatMap(Files, (files) => files.forget(collection, ids))),
    erase: (collection: string, id: string) =>
      run(
        Effect.gen(function* () {
          const { sql, batch } = yield* Database;
          yield* batch(yield* (yield* Files).erase(collection, sql`SELECT ${id} AS id`));
        }),
      ),
    readBytes: (id: string) => run(Effect.flatMap(Files, (files) => files.readBytes(id))),
    usersOf: (id: string) => run(Effect.flatMap(Files, (files) => files.usersOf([id]))),
    use: (owner: FileOwner, ids: readonly string[]) =>
      run(
        Effect.gen(function* () {
          const { batch } = yield* Database;
          yield* batch((yield* Files).use(owner, ids));
        }),
      ),
    cleanUp: () =>
      Effect.runPromise(
        jobs
          .run("files.clean_up", {})
          .pipe(Effect.provideService(Call, callOf({})), Effect.provide(context)),
      ),
  };
}
