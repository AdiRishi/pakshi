import type { D1Database } from "@cloudflare/workers-types";
import type { BatchItem, BatchResponse } from "drizzle-orm/batch";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** A query that has not run yet. It can join others in one atomic batch. */
export type Statement = BatchItem<"sqlite">;
export type Statements = readonly [Statement, ...Statement[]];

export class DatabaseError extends Schema.TaggedError<
  DatabaseError,
  { readonly brand: unique symbol }
>()("DatabaseError", {
  message: Schema.String,
  /** Set when stored data refuses the write. Columns are written as "table.column". */
  constraint: Schema.optionalKey(
    Schema.Union([
      Schema.Struct({
        kind: Schema.Literal("unique"),
        columns: Schema.Array(Schema.String),
        /** Named instead of the columns when the index holds an expression. */
        index: Schema.optionalKey(Schema.String),
      }),
      Schema.Struct({ kind: Schema.Literal("reference") }),
    ]),
  ),
}) {}

/** The environment's database. A module only uses tables that start with its own name. */
export class Database extends Context.Service<
  Database,
  {
    /**
     * Builds queries without running them. `$client` is the D1 binding, for a library that runs
     * its own queries.
     */
    readonly db: DrizzleD1Database & { readonly $client: D1Database };
    readonly run: <A>(query: PromiseLike<A>) => Effect.Effect<A, DatabaseError>;
    /** Commits every statement or none. An update that matches no rows still succeeds. */
    readonly batch: <const T extends Statements>(
      statements: T,
    ) => Effect.Effect<BatchResponse<T>, DatabaseError>;
  }
>()("runtime/Database") {}
