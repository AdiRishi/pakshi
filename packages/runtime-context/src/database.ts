import { DatabaseError, type Database } from "@pakshi/runtime";
import { is } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { SQLiteRaw } from "drizzle-orm/sqlite-core/query-builders/raw";
import * as Effect from "effect/Effect";

function databaseError(error: Error) {
  // Drizzle's own message repeats the bound values, which can be a customer's data.
  const { message } =
    error.message.startsWith("Failed query:") && error.cause instanceof Error ? error.cause : error;
  const index = /UNIQUE constraint failed: index '([^']+)'/u.exec(message)?.[1];
  if (index !== undefined)
    return new DatabaseError({ message, constraint: { kind: "unique", columns: [], index } });
  const columns = /UNIQUE constraint failed: ([\w., ]+)/u.exec(message)?.[1]?.split(", ");
  if (columns) return new DatabaseError({ message, constraint: { kind: "unique", columns } });
  if (message.includes("FOREIGN KEY constraint failed"))
    return new DatabaseError({ message, constraint: { kind: "reference" } });
  return new DatabaseError({ message });
}

function attempt<A>(run: () => PromiseLike<A>) {
  return Effect.tryPromise({
    try: async () => run(),
    catch: (error) =>
      error instanceof Error ? databaseError(error) : new DatabaseError({ message: String(error) }),
  });
}

export function openDatabase(d1: D1Database): Database["Service"] {
  const db = drizzle(d1);
  return {
    db,
    run: (query) => attempt(() => query),
    batch: (statements) =>
      attempt(() => {
        // Drizzle 0.45 forgets to prepare a raw statement that has bound values.
        for (const statement of statements)
          if (is(statement, SQLiteRaw))
            Object.assign(statement, { stmt: d1.prepare(statement.getQuery().sql) });
        return db.batch(statements);
      }),
  };
}
