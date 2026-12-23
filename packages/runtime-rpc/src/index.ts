import type { D1Database } from "@cloudflare/workers-types";
import type { Caller, RuntimeModule } from "@pakshi/runtime";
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
    const ordered = new Set<string>();
    const afterStorage = new Set(["data", "content", "forms"]);
    const before: Effect.Effect<void>[] = [];
    const after: Effect.Effect<void>[] = [];
    const pending = new Set<string>();
    const visit = (item: Extension) => {
      if (ordered.has(item.name)) return;
      if (pending.has(item.name))
        throw new InvalidModule({ message: `Circular module dependency: ${item.name}.` });
      pending.add(item.name);
      const module = this.#implementation(item);
      for (const dependency of module.requires) {
        const other = requested.get(dependency);
        if (other) visit(other);
        else if (dependency === "extensions" || !Object.hasOwn(config, dependency))
          throw new InvalidModule({ message: `${item.name} requires ${dependency}.` });
      }
      pending.delete(item.name);
      ordered.add(item.name);
      if (module.requires.some((name) => afterStorage.has(name))) afterStorage.add(item.name);
      const { initialize } = module.connect(db, item.options);
      if (initialize) (afterStorage.has(item.name) ? after : before).push(initialize);
    };
    for (const item of requested.values()) visit(item);
    return { before, after };
  }

  plan(db: D1Database, config: RuntimeConfig) {
    return Effect.try({
      try: () => this.#plan(db, config),
      catch: (error) =>
        error instanceof InvalidModule
          ? error
          : new InvalidModule({ message: "Invalid module settings." }),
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
