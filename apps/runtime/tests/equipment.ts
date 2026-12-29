import { Call, connect, defineModule } from "@repo/module/added";
import { contract, operation } from "@repo/module/contract";
import { Database, Refusal, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const Ticket = Schema.Struct({ reference: Schema.String });
const tickets = rowsOf(Ticket);
const equipment = contract("kiln-equipment", {
  operations: {
    pending: operation({
      says: "Lists equipment waiting to be collected.",
      reads: true,
      who: { staff: { can: "people.read" } },
      input: {},
      output: Schema.Array(Ticket),
    }),
    collect: operation({
      says: "Records a handover.",
      who: { staff: { can: "kiln-equipment.collect" } },
      input: Ticket.fields,
      output: Schema.Struct({ by: Schema.String, actor: Schema.String }),
    }),
    collect_and_notify: operation({
      says: "Records a handover and sends a receipt.",
      who: { staff: { can: "kiln-equipment.collect" } },
      input: Ticket.fields,
      output: Schema.Void,
      waits: true,
    }),
    reopen: operation({
      says: "Corrects a pickup recorded by mistake.",
      who: { staff: { can: "kiln-equipment.edit" } },
      input: Ticket.fields,
      output: Schema.Void,
    }),
  },
});

const pickups = defineModule(equipment, {
  migrations: [
    [
      "CREATE TABLE kiln_equipment_pending (reference TEXT PRIMARY KEY) STRICT",
      "INSERT INTO kiln_equipment_pending VALUES ('Aya'), ('Lee')",
    ],
  ],
  handlers: {
    collect_and_notify: Effect.fnUntraced(function* ({ reference }) {
      const { sql } = yield* Database;
      yield* sql`DELETE FROM kiln_equipment_pending WHERE reference = ${reference}`;
      return yield* new Refusal({ code: "condition", message: "The receipt could not be sent." });
    }),
    reopen: Effect.fnUntraced(function* ({ reference }) {
      const { sql } = yield* Database;
      yield* sql`INSERT INTO kiln_equipment_pending VALUES (${reference}) ON CONFLICT DO NOTHING`;
    }),
    pending: () =>
      Database.use(({ sql }) =>
        tickets(sql`SELECT reference FROM kiln_equipment_pending ORDER BY reference`),
      ),
    collect: Effect.fnUntraced(function* ({ reference }) {
      const { sql } = yield* Database;
      const { staff, actor } = yield* Call;
      const [ticket] =
        yield* sql`DELETE FROM kiln_equipment_pending WHERE reference = ${reference} RETURNING reference`;
      if (!ticket) return yield* new Refusal({ code: "condition", message: "Already collected." });
      return { by: staff?.name ?? "", actor };
    }),
  },
});

export default {
  ...connect([pickups, { id: "kiln-lessons", migrations: [] }]),
  studioPages: {
    "kiln-equipment/pickups": "function Pickups() {}",
    "kiln-equipment/desk": "function Desk() {}",
    "kiln-equipment/refunds": "function Refunds() {}",
    "kiln-lessons/roll": "function Roll() {}",
    office: "function Office() {}",
  },
};
