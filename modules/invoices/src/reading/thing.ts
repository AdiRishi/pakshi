import { Database, type ReadThing } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { invoices } from "../contract/index.ts";
import { findStored } from "../keeping/keep.ts";
import { forStaff } from "../texts/staff/index.ts";
import { findChosen } from "./download.ts";

const read = Schema.decodeUnknownOption(invoices.operations.download.input);

/** What somebody downloads, for the activity log: the number of one, or how many. */
export const documentsThing: ReadThing<Database> = Effect.fnUntraced(function* (input) {
  const asked = Option.getOrUndefined(read(input));
  const ids = asked ? yield* findChosen(asked.chosen) : [];
  const [first, ...others] = ids;
  if (first === undefined) return null;
  const { sql } = yield* Database;
  const [one] = others.length ? [] : yield* findStored(sql`id = ${first}`);
  return {
    kind: "invoice",
    id: one?.id ?? null,
    name: one?.content.document.number ?? forStaff.said("log.documents", { count: ids.length }),
    needs: "payments.read",
    fields: {},
  };
});
