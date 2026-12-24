import {
  action,
  Database,
  defineJob,
  defineModule,
  fields,
  handleJob,
  Jobs,
  operation,
  page,
  pageByOffset,
} from "@pakshi/runtime";
import { and, asc, count, eq, getTableColumns, sql } from "drizzle-orm";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";
import { Effect, Schema } from "effect";

const seats = sqliteTable("reservations_seats", {
  reference: text("reference").primaryKey(),
  status: text("status", { enum: ["reserved", "waiting"] }).notNull(),
  requestedAt: text("requested_at").notNull(),
});

const Status = Schema.Literals(["reserved", "waiting"]);
const Reference = Schema.Struct({ reference: Schema.NonEmptyString });

const FillSeat = defineJob("fill-seat", Schema.Null);

/** Holds a fixed number of seats and a waiting list. */
export default defineModule({
  name: "reservations",
  options: Schema.Struct({ capacity: Schema.Int.check(Schema.isGreaterThan(0)) }),
  permissions: { manage: { label: "Manage reservations" } },
  migrations: [
    [
      `CREATE TABLE reservations_seats (
        reference TEXT PRIMARY KEY,
        status TEXT NOT NULL CHECK (status IN ('reserved', 'waiting')),
        requested_at TEXT NOT NULL
      ) STRICT`,
      "CREATE INDEX reservations_queue ON reservations_seats (status, requested_at)",
    ],
  ],
  make: Effect.fnUntraced(function* ({ capacity }) {
    const { db, run, batch } = yield* Database;
    const jobs = yield* Jobs;

    const reserved = db.select({ total: count() }).from(seats).where(eq(seats.status, "reserved"));
    const waiting = db.select({ total: count() }).from(seats).where(eq(seats.status, "waiting"));
    const find = (reference: string) =>
      db.select().from(seats).where(eq(seats.reference, reference));

    return {
      site: {
        reserve: operation(
          Reference,
          Status,
          Effect.fnUntraced(function* ({ reference }) {
            const now = new Date().toISOString();
            // The count and the insert share one statement, so two people cannot take one seat.
            const [, [seat]] = yield* batch([
              db
                .insert(seats)
                .select(
                  sql`SELECT ${reference},
                    CASE WHEN (${reserved}) < ${capacity} THEN 'reserved' ELSE 'waiting' END,
                    ${now} WHERE true`,
                )
                .onConflictDoNothing(),
              find(reference),
            ]);
            return seat?.status ?? "waiting";
          }),
        ),
      },
      studio: [
        page("seats", {
          label: "Seats",
          icon: "ticket",
          permission: "manage",
          badge: Effect.map(run(waiting), ([row]) => row?.total ?? 0),
          fields: {
            reference: fields.text(),
            status: fields.select(["reserved", "waiting"]),
            requestedAt: fields.datetime(),
          },
          list: pageByOffset(({ limit, offset }) =>
            run(
              db
                .select({ id: seats.reference, ...getTableColumns(seats) })
                .from(seats)
                .orderBy(asc(seats.status), asc(seats.requestedAt), asc(seats.reference))
                .limit(limit)
                .offset(offset),
            ),
          ),
          actions: {
            release: action({
              label: "Release seat",
              confirm: "The next person on the waiting list gets it.",
              run: Effect.fnUntraced(function* ({ id }) {
                const [released] = yield* batch([
                  db.delete(seats).where(eq(seats.reference, id)).returning(),
                  // Saved with the change, so a freed seat is always offered to the next person.
                  yield* jobs.save(FillSeat, null),
                ]);
                return { status: released.length ? "done" : "missing" } as const;
              }),
            }),
          },
        }),
      ],
      jobs: [
        // The capacity check makes a repeated delivery harmless.
        handleJob(FillSeat, () =>
          Effect.asVoid(
            run(
              db
                .update(seats)
                .set({ status: "reserved" })
                .where(
                  and(
                    sql`(${reserved}) < ${capacity}`,
                    eq(
                      seats.reference,
                      sql`(SELECT reference FROM reservations_seats WHERE status = 'waiting'
                        ORDER BY requested_at, reference LIMIT 1)`,
                    ),
                  ),
                ),
            ),
          ),
        ),
      ],
    };
  }),
});
