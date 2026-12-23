import { defineRuntimeModule, operation } from "@pakshi/runtime";
import { Effect, Schema } from "effect";

export default defineRuntimeModule({
  name: "reservations",
  version: "1.0.0",
  options: Schema.Struct({ capacity: Schema.Int.check(Schema.isGreaterThan(0)) }),
  setup({ db, options }) {
    const initialize = Effect.promise(async () => {
      await db
        .prepare("CREATE TABLE IF NOT EXISTS reservations (reference TEXT PRIMARY KEY) STRICT")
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
                  .prepare(`INSERT OR IGNORE INTO reservations (reference)
                  SELECT ? WHERE (SELECT count(*) FROM reservations) < ?`)
                  .bind(reference, options.capacity),
                db.prepare("SELECT 1 FROM reservations WHERE reference = ?").bind(reference),
              ]);
              return saved?.results.length ? ("reserved" as const) : ("full" as const);
            }),
        ),
      },
    };
  },
});
