import type { DurableObjectStorage } from "@cloudflare/workers-types";
import { SqliteClient } from "@effect/sql-sqlite-do";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type { SqlClient } from "effect/sql/SqlClient";
import { classifySqliteError, SqlError } from "effect/sql/SqlError";
import type { Statement } from "effect/sql/Statement";

/** A rule of the database stopped a write. Nothing of its batch was saved. */
export class RuleBroken extends Schema.TaggedError<RuleBroken, { readonly brand: unique symbol }>(
  "@repo/kernel/RuleBroken",
)("RuleBroken", {
  /** The name that `guard` was given, or the columns of a unique index as `table.column`. */
  rule: Schema.String,
  kind: Schema.Literals(["guard", "unique", "foreign"]),
}) {
  override get message() {
    return `The rule ${this.rule} stopped a write.`;
  }
}

type Rows<Statements extends readonly Statement<object>[]> = {
  readonly [K in keyof Statements]: Effect.Success<Statements[K]>;
};

/** The part of a Durable Object's storage that holds the site's database. */
export type SiteStorage = Pick<DurableObjectStorage, "sql" | "transactionSync">;

/** The site's database. Whatever uses it runs inside the site's object, beside the data. */
export class Database extends Context.Service<
  Database,
  {
    /** Builds statements, and runs the ones that you `yield*`. */
    readonly sql: SqlClient;
    /** Saves everything or nothing. It returns the rows of each statement. */
    readonly batch: <const Statements extends readonly Statement<object>[]>(
      statements: Statements,
    ) => Effect.Effect<Rows<Statements>, RuleBroken | SqlError>;
    /**
     * Undoes the batch it is in if `broken` finds a row. Put it after the writes that it checks,
     * and name the rule, so that you can catch `RuleBroken` and say what was wrong.
     */
    readonly guard: (rule: string, broken: Statement<object>) => Statement<object>;
  }
>()("@repo/kernel/Database") {
  static readonly layer = (storage: SiteStorage) =>
    Layer.effect(
      Database,
      Effect.gen(function* () {
        const client = yield* SqliteClient.SqliteClient;
        return Database.of({
          sql: client,
          batch: <const Statements extends readonly Statement<object>[]>(statements: Statements) =>
            Effect.try({
              try: () =>
                // SAFETY: each statement gives the rows that its own type names.
                storage.transactionSync(() =>
                  statements.map((statement) => {
                    const [text, values] = statement.compile();
                    return storage.sql.exec(text, ...values).toArray();
                  }),
                ) as Rows<Statements>,
              catch: (cause) =>
                explain(
                  new SqlError({
                    reason: classifySqliteError(cause, {
                      message: "Failed to execute batch",
                      operation: "execute",
                    }),
                  }),
                ),
            }),
          guard: (rule, broken) =>
            client`INSERT INTO pakshi_guard (rule) SELECT ${rule} WHERE EXISTS (${broken})`,
        });
      }),
    ).pipe(Layer.provide(SqliteClient.layer({ db: storage.sql })));
}

const unique = /UNIQUE constraint failed: (.+?)(?:: SQLITE_CONSTRAINT|$)/u;
const guarded = /^(.+): SQLITE_CONSTRAINT \(extended: SQLITE_CONSTRAINT_TRIGGER\)$/su;

/** SQLite reports every failure as text. This reads the ones that a caller can expect. */
function explain(error: SqlError): RuleBroken | SqlError {
  const { cause } = error.reason;
  const text = cause instanceof Error ? cause.message : String(cause);
  const columns = unique.exec(text)?.[1];
  if (columns) return new RuleBroken({ kind: "unique", rule: columns });
  if (text.includes("FOREIGN KEY constraint failed"))
    return new RuleBroken({ kind: "foreign", rule: "reference" });
  const rule = guarded.exec(text)?.[1];
  return rule ? new RuleBroken({ kind: "guard", rule }) : error;
}
