import { Database, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

export const full = new Refusal({ code: "full", message: "The class is full." });

export const openRegister = Effect.gen(function* () {
  const { sql, guard } = yield* Database;
  yield* sql`CREATE TABLE bookings (student TEXT PRIMARY KEY)`;
  return {
    book: (student: string) => sql`INSERT INTO bookings (student) VALUES (${student})`,
    capacity: (places: number) =>
      guard("class full", sql`SELECT 1 WHERE (SELECT count(*) FROM bookings) > ${places}`),
    students: Effect.map(sql<{ student: string }>`SELECT student FROM bookings`, (rows) =>
      rows.map(({ student }) => student).sort(),
    ),
  };
});
