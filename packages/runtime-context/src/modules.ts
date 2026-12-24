import {
  InvalidRelease,
  type CoreServices,
  type ModuleHandlers,
  type RuntimeModule,
  tablePrefix,
} from "@pakshi/runtime";
import { settingPrefix, type JsonObject } from "@repo/protocol";
import type { HealthProblem } from "@repo/studio-contract/site";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Scope from "effect/Scope";

import { SavedSetting } from "./host.ts";
import { MigrationError, prepareMigrations } from "./migrations.ts";
import { pageHandlers } from "./studio.ts";

/** A module this release uses, with the site's settings for it. */
export interface ModuleEntry {
  readonly module: RuntimeModule;
  readonly options: JsonObject;
}

export interface LoadedModule {
  readonly module: RuntimeModule;
  readonly handlers: ModuleHandlers;
}
export type LoadedModules = ReadonlyMap<string, LoadedModule>;
export interface LoadedRelease {
  readonly modules: LoadedModules;
  /** Everything that modules provide to each other. */
  readonly services: Context.Context<never>;
}

const invalid = (message: string) => new InvalidRelease({ message });

/** "email/Email" is the Email service of the email module. */
function missing(module: string, service: string) {
  const [owner = service, name = service] = service.split("/");
  return invalid(
    `${module} needs ${name}. Add the ${owner} module to modules in pakshi.config.ts.`,
  );
}

/** Puts every module after the ones whose services it needs. */
export const planModules = Effect.fnUntraced(function* (entries: readonly ModuleEntry[]) {
  const byName = new Map<string, ModuleEntry>();
  const providers = new Map<string, ModuleEntry>();
  for (const entry of entries) {
    const { name, provides } = entry.module;
    if (byName.has(name)) return yield* invalid(`Add the ${name} module only once.`);
    const prefix = tablePrefix(name);
    const other = [...byName.keys()].find((known) => tablePrefix(known) === prefix);
    if (other)
      return yield* invalid(
        `The ${other} and ${name} modules would share the ${prefix} tables and the ${settingPrefix(name)} settings. Remove one of them.`,
      );
    byName.set(name, entry);
    for (const service of provides) providers.set(service, entry);
  }
  const ordered = new Set<ModuleEntry>();
  const path: string[] = [];
  const visit: (entry: ModuleEntry) => Effect.Effect<void, InvalidRelease> = Effect.fnUntraced(
    function* (entry) {
      if (ordered.has(entry)) return;
      const { name, needs } = entry.module;
      if (path.includes(name))
        return yield* invalid(
          `${[...path.slice(path.indexOf(name)), name].join(" needs ")}. Remove one of these modules.`,
        );
      path.push(name);
      for (const service of needs) {
        const provider = providers.get(service);
        if (!provider) return yield* missing(name, service);
        yield* visit(provider);
      }
      path.pop();
      ordered.add(entry);
    },
  );
  for (const entry of byName.values()) yield* visit(entry);
  return [...ordered];
});

/**
 * Builds the modules of one release. Releases never change, so a Worker isolate can
 * build each one once and keep it. Nothing here may do I/O or hold a request's data.
 */
export const loadModules = Effect.fnUntraced(function* (
  entries: readonly ModuleEntry[],
  core: (module: string) => Context.Context<CoreServices>,
) {
  const scope = Scope.makeUnsafe();
  let provided = Context.empty();
  const configured = [];
  for (const { module, options } of yield* planModules(entries)) {
    const settings = yield* module.configure(options);
    if (settings.layer) {
      const services = Context.merge(provided, core(module.name));
      provided = Context.merge(
        provided,
        yield* Effect.provideService(settings.layer(services), Scope.Scope, scope),
      );
    }
    configured.push({ module, make: settings.make });
  }
  const loaded = new Map<string, LoadedModule>();
  for (const { module, make } of configured) {
    const handlers = yield* make(Context.merge(provided, core(module.name))).pipe(
      Effect.catchIf(
        (error) => error instanceof SavedSetting,
        () => Effect.succeed(null),
      ),
    );
    // This is a check without the host's saved settings, and the new Runtime repeats it.
    if (!handlers) continue;
    const pages = pageHandlers(handlers.studio ?? []);
    loaded.set(module.name, {
      module,
      handlers: {
        ...handlers,
        staff: { ...handlers.staff, ...pages.staff },
        staffHttp: { ...handlers.staffHttp, ...pages.staffHttp },
      },
    });
  }
  return { modules: loaded, services: provided };
});

/** A query that a module declares may only run much later, so a mistake in it must show now. */
const checkQuery = (d1: D1Database, module: string, field: string, query: string) =>
  Effect.tryPromise({
    try: () => d1.prepare(`SELECT * FROM (${query}) LIMIT 0`).all(),
    catch: (error) => invalid(`The ${field} query of ${module} does not work. ${String(error)}`),
  });

/** For a backup, which reads them from the exported database because it runs no module code. */
const fileQueries = Effect.fnUntraced(function* (d1: D1Database, modules: LoadedModules) {
  const changes = [
    d1.prepare(`CREATE TABLE IF NOT EXISTS runtime_files (
      module TEXT PRIMARY KEY, query TEXT NOT NULL
    ) STRICT`),
  ];
  for (const { module } of modules.values()) {
    const { name, requiredFiles: query } = module;
    if (query === null) {
      changes.push(d1.prepare("DELETE FROM runtime_files WHERE module = ?").bind(name));
      continue;
    }
    yield* checkQuery(d1, name, "requiredFiles", query);
    changes.push(
      d1
        .prepare(
          `INSERT INTO runtime_files VALUES (?, ?)
            ON CONFLICT (module) DO UPDATE SET query = excluded.query`,
        )
        .bind(name, query),
    );
  }
  return changes;
});

export interface PreparedRelease {
  readonly hides: boolean;
  /** A module's options in each release whose data has to stay in view. */
  readonly shown?: (module: string) => readonly JsonObject[];
  /** A module's options in the release that visitors see now. */
  readonly live?: (module: string) => JsonObject | undefined;
  /** The full names of the settings that the operator sets with this release. */
  readonly given?: readonly string[] | null;
}

/** Checks the history of all these modules, then runs the migrations that are missing. */
export const migrateModules = Effect.fnUntraced(function* (
  d1: D1Database,
  modules: readonly RuntimeModule[],
) {
  yield* Effect.tryPromise({
    try: async () => {
      const apply = await prepareMigrations(
        d1,
        modules.map(({ name, migrations, privateMigrations }) => ({
          module: name,
          migrations,
          privateMigrations,
        })),
      );
      await apply();
    },
    catch: (error) =>
      error instanceof MigrationError ? invalid(error.message) : new Error(String(error)),
  });
});

/** Installs migrations, checks every module against the stored data, then applies its changes. */
export const prepareModules = Effect.fnUntraced(function* (
  d1: D1Database,
  modules: LoadedModules,
  { hides, live, shown, given = null }: PreparedRelease,
) {
  yield* migrateModules(
    d1,
    [...modules.values()].map(({ module }) => module),
  );
  const changes: Effect.Effect<void, Error>[] = [];
  for (const [name, { handlers }] of modules)
    if (handlers.prepare)
      changes.push(
        yield* handlers.prepare({ hides, live: live?.(name), shown: shown?.(name) ?? [], given }),
      );
  const queries = yield* fileQueries(d1, modules);
  for (const { module } of modules.values())
    if (module.unfinished !== null)
      yield* checkQuery(d1, module.name, "unfinished", module.unfinished);
  for (const change of changes) yield* change;
  yield* Effect.promise(() => d1.batch(queries));
});

/** What keeps the live release from following all its rules. */
export class Unsettled extends Data.TaggedError("Unsettled")<{
  readonly problems: readonly HealthProblem[];
  readonly message: string;
}> {}

/** Staff can change the records that a module refuses. Any other failure is for the operator. */
function problemOf(module: string, cause: Cause.Cause<Error>) {
  const error = Cause.squash(cause);
  return {
    module,
    for: Predicate.isTagged(error, "InvalidRelease") ? "staff" : "operator",
    message: error instanceof Error ? error.message : String(error),
  } as const;
}

/** Lets each module remove what this release does not need. One failure does not stop the others. */
export const settleModules = Effect.fnUntraced(function* (modules: LoadedModules) {
  const problems: ReturnType<typeof problemOf>[] = [];
  for (const [name, { handlers }] of modules)
    if (handlers.settle)
      // A module can also fail in ways that its types don't show.
      yield* Effect.suspend(handlers.settle).pipe(
        Effect.catchCause((cause) => Effect.sync(() => problems.push(problemOf(name, cause)))),
      );
  if (!problems.length) return;
  const reasons = problems.map(({ module, message }) => `${module}: ${message}`);
  return yield* new Unsettled({
    problems,
    message: `The live release does not follow all its rules yet. ${reasons.join(" ")}`,
  });
});
