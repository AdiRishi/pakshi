import type { D1Database } from "@cloudflare/workers-types";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export interface Caller {
  readonly user: { readonly id: string; readonly email: string } | null;
  readonly guestId: string | null;
}

export type Operation = (input: Schema.Json, caller: Caller) => Effect.Effect<Schema.Json>;

const strict = { onExcessProperty: "error" } as const;

/** Only operations registered on the site's interface are callable across Workers. */
export function operation<Input, Output>(
  input: Schema.Decoder<Input>,
  output: Schema.Codec<Output, Schema.Json>,
  run: (input: Input, caller: Caller) => Effect.Effect<Output>,
): Operation {
  const read = Schema.decodeUnknownSync(input, strict);
  const write = Schema.encodeSync(output, strict);
  return (value, caller) => Effect.map(run(read(value), caller), write);
}

export interface RuntimeOperations {
  readonly initialize?: Effect.Effect<void>;
  readonly site: Readonly<Record<string, Operation>>;
}

export interface RuntimeModule {
  readonly name: string;
  readonly version: string;
  readonly requires: readonly string[];
  connect(db: D1Database, options: Schema.JsonObject): RuntimeOperations;
}

interface ModuleDefinition<Options> {
  readonly name: string;
  readonly version: string;
  readonly requires?: readonly string[];
  readonly options: Schema.Decoder<Options>;
  setup(context: {
    db: D1Database;
    options: Options;
    /** Names a module-owned table whose rows belong in the site's backup. */
    readonly dataTable: (name: string) => string;
  }): RuntimeOperations;
}

/** Connect a trusted implementation to one site's database and validated settings. */
export function defineRuntimeModule<Options>(definition: ModuleDefinition<Options>): RuntimeModule {
  const decode = Schema.decodeUnknownSync(definition.options, strict);
  const prefix = "ext_" + new TextEncoder().encode(definition.name).toHex() + "_";
  function dataTable(name: string) {
    if (!/^[a-z][a-z0-9_]*$/u.test(name)) throw new Error("Invalid module table name.");
    return prefix + name;
  }
  return {
    name: definition.name,
    version: definition.version,
    requires: definition.requires ?? [],
    connect(db, options) {
      return definition.setup({ db, options: decode(options), dataTable });
    },
  };
}
