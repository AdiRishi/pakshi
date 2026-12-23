import type { D1Database } from "@cloudflare/workers-types";
import type { Caller, RuntimeModule } from "@pakshi/runtime";
import { migrationEffect, prepareModuleMigrations, type ModuleMigration } from "@repo/migrations";
import type { Extension, RuntimeConfig } from "@repo/module-plan";
import type { ModuleRequest } from "@repo/protocol";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

class InvalidModule extends Schema.TaggedError<InvalidModule, { readonly brand: unique symbol }>()(
  "InvalidModule",
  { message: Schema.String },
) {}

const request = Schema.decodeUnknownSync(
  Schema.Struct({
    name: Schema.NonEmptyString,
    version: Schema.NonEmptyString,
    method: Schema.NonEmptyString,
    input: Schema.Json,
    cookie: Schema.optional(Schema.String),
    guest: Schema.optional(Schema.String),
  }),
  { onExcessProperty: "error" },
);

export class ModuleCatalogue {
  readonly #modules = new Map<string, RuntimeModule>();

  install(module: RuntimeModule) {
    if (this.#modules.has(module.name)) throw new Error(`Duplicate module: ${module.name}.`);
    this.#modules.set(module.name, module);
  }

  #implementation({ name, version }: Extension) {
    const module = this.#modules.get(name);
    if (!module || module.version !== version)
      throw new InvalidModule({ message: `The host does not supply ${name}@${version}.` });
    return module;
  }

  #plan(db: D1Database, config: RuntimeConfig) {
    const requested = new Map(config.extensions?.map((item) => [item.name, item]));
    type Storage = "collections" | "forms";
    const remaining = new Set<Storage>(["collections", "forms"]);
    const ordered = new Map<string, Set<Storage>>();
    type Installer = { owner: string; initialize: Effect.Effect<void> | undefined };
    const before: Installer[] = [];
    const after: (Storage | Installer)[] = [];
    const migrations: ModuleMigration[] = [];
    const pending = new Set<string>();
    const visit = (item: Extension): Set<Storage> => {
      const visited = ordered.get(item.name);
      if (visited) return visited;
      const required = new Set<Storage>();
      if (pending.has(item.name))
        throw new InvalidModule({ message: `Circular module dependency: ${item.name}.` });
      pending.add(item.name);
      const module = this.#implementation(item);
      for (const dependency of module.requires) {
        const other = requested.get(dependency);
        if (other) {
          for (const storage of visit(other)) required.add(storage);
          continue;
        }
        if (dependency === "extensions" || !Object.hasOwn(config, dependency))
          throw new InvalidModule({ message: `${item.name} requires ${dependency}.` });
        if (dependency === "forms") required.add("forms");
        if (dependency === "content" || dependency === "data") required.add("collections");
      }
      pending.delete(item.name);
      ordered.set(item.name, required);
      const { initialize } = module.connect(db, item.options);
      for (const change of module.migrations ?? [])
        migrations.push({ ...change, owner: item.name });
      if (initialize || module.migrations?.length) {
        for (const storage of required) if (remaining.delete(storage)) after.push(storage);
        (required.size ? after : before).push({ owner: item.name, initialize });
      }
      return required;
    };
    for (const item of requested.values()) visit(item);
    return { steps: [...before, ...after, ...remaining], migrations, owners: requested.keys() };
  }

  plan(db: D1Database, config: RuntimeConfig) {
    const plan = Effect.try({
      try: () => this.#plan(db, config),
      catch: (error) =>
        error instanceof InvalidModule
          ? error
          : new InvalidModule({ message: "Invalid module settings." }),
    });
    return Effect.gen(function* () {
      const { steps, migrations, owners } = yield* plan;
      const pending = yield* migrationEffect(() => prepareModuleMigrations(db, migrations, owners));
      const changes = Map.groupBy(pending, ({ owner }) => owner);
      return steps.map((step) => {
        if (step === "collections" || step === "forms") return step;
        return Effect.gen(function* () {
          for (const change of changes.get(step.owner) ?? []) yield* migrationEffect(change.run);
          if (step.initialize) yield* step.initialize;
        });
      });
    });
  }

  invoke(
    db: D1Database,
    config: RuntimeConfig,
    input: ModuleRequest,
    identify: (credentials: Pick<ModuleRequest, "cookie" | "guest">) => Promise<Caller>,
  ) {
    return Effect.suspend(() => {
      const { name, version, method, input: value, cookie, guest } = request(input);
      const item = config.extensions?.find(
        (entry) => entry.name === name && entry.version === version,
      );
      if (!item) throw new Error("Module not enabled.");
      const { site } = this.#implementation(item).connect(db, item.options);
      const operation = Object.hasOwn(site, method) && site[method];
      if (!operation) throw new Error("Unknown site operation.");
      return Effect.flatMap(
        Effect.promise(() => identify({ cookie, guest })),
        (caller) => operation(value, caller),
      );
    });
  }
}
