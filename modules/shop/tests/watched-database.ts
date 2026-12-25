const rowsIn = (results: readonly D1Result[]) =>
  results.reduce((sum, { meta }) => sum + meta.rows_read, 0);

/** The real database. It tells after each answer how many rows were read for it. */
export function watched(db: D1Database, onAnswer: (rows: number) => void): D1Database {
  const originals = new WeakMap<D1PreparedStatement, D1PreparedStatement>();
  const wrap = (statement: D1PreparedStatement): D1PreparedStatement => {
    const wrapped = new Proxy(statement, {
      get: (target, name) => {
        if (name === "bind") return (...values: unknown[]) => wrap(target.bind(...values));
        if (name !== "all")
          // SAFETY: Only code that knows this type asks it for something.
          return target[name as keyof D1PreparedStatement];
        return async () => {
          const result = await target.all();
          onAnswer(rowsIn([result]));
          return result;
        };
      },
    });
    originals.set(wrapped, statement);
    return wrapped;
  };
  return new Proxy(db, {
    get: (target, name) => {
      if (name === "prepare") return (text: string) => wrap(target.prepare(text));
      if (name !== "batch")
        // SAFETY: Only code that knows this type asks it for something.
        return target[name as keyof D1Database];
      return async (statements: D1PreparedStatement[]) => {
        const results = await target.batch(
          statements.map((statement) => originals.get(statement) ?? statement),
        );
        onAnswer(rowsIn(results));
        return results;
      };
    },
  });
}
