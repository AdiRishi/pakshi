/** What happens when a Worker is stopped: nothing after that moment runs. */
export class Life {
  /** Stops after this many writes and questions to the bank. */
  stopsAfter = Infinity;
  steps = 0;
  /** The statements that this Worker has asked of the database. Cloudflare allows only so many. */
  questions = 0;
  isOver = false;

  /** Throws once this Worker was stopped. */
  readonly check = () => {
    if (this.isOver) throw new Error("This Worker was stopped.");
  };
  /** Counts something that lasts. */
  readonly step = () => {
    this.steps += 1;
    if (this.steps === this.stopsAfter) this.isOver = true;
    this.check();
  };
  readonly start = () => {
    this.isOver = false;
    this.stopsAfter = Infinity;
  };
}

const writes = /^\s*(?:INSERT|UPDATE|DELETE)/iu;

/** The real database, which a test can cut off after any single write. */
export function fragile(db: D1Database, life: Life): D1Database {
  const originals = new WeakMap<D1PreparedStatement, D1PreparedStatement>();
  const wrap = (statement: D1PreparedStatement, text: string): D1PreparedStatement => {
    const wrapped = new Proxy(statement, {
      get: (target, name) => {
        if (name === "bind") return (...values: unknown[]) => wrap(target.bind(...values), text);
        if (name !== "all")
          // SAFETY: Only code that knows this type asks it for something.
          return target[name as keyof D1PreparedStatement];
        return async () => {
          life.check();
          life.questions += 1;
          const result = await target.all();
          if (writes.test(text)) life.step();
          return result;
        };
      },
    });
    originals.set(wrapped, statement);
    return wrapped;
  };
  return new Proxy(db, {
    get: (target, name) => {
      if (name === "prepare") return (text: string) => wrap(target.prepare(text), text);
      if (name !== "batch")
        // SAFETY: Only code that knows this type asks it for something.
        return target[name as keyof D1Database];
      return async (statements: D1PreparedStatement[]) => {
        life.check();
        life.questions += statements.length;
        const result = await target.batch(
          statements.map((statement) => originals.get(statement) ?? statement),
        );
        life.step();
        return result;
      };
    },
  });
}
