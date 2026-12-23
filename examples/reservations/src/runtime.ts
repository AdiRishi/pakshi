import { defineRuntimeModule, operation } from "@pakshi/runtime";
import { Effect, Schema } from "effect";

export default defineRuntimeModule({
  name: "reservations",
  version: "1.0.0",
  options: Schema.Struct({ capacity: Schema.Int.check(Schema.isGreaterThan(0)) }),
  setup({ db, options, dataTable }) {
    const seats = dataTable("seats");
    const initialize = Effect.promise(async () => {
      await db
        .prepare(`CREATE TABLE IF NOT EXISTS ${seats} (reference TEXT PRIMARY KEY) STRICT`)
        .run();
    });
    return {
      initialize,
      site: {
        reserve: operation(
          Schema.Struct({ reference: Schema.NonEmptyString }),
          Schema.Literals(["reserved", "full"]),
          ({ reference }) =>
            Effect.promise(async () => {
              const [, saved] = await db.batch([
                db
                  .prepare(`INSERT OR IGNORE INTO ${seats} (reference)
                  SELECT ? WHERE (SELECT count(*) FROM ${seats}) < ?`)
                  .bind(reference, options.capacity),
                db.prepare(`SELECT 1 FROM ${seats} WHERE reference = ?`).bind(reference),
              ]);
              return saved?.results.length ? ("reserved" as const) : ("full" as const);
            }),
        ),
      },
    };
  },
});
