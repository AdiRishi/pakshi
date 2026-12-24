import { Memberships, Purchases } from "@pakshi/access-service";
import { Customers } from "@pakshi/customer-service";
import { Caller, Database, defineModule, operation, Users } from "@pakshi/runtime";
import { AccessProblem, ProblemReport } from "@repo/access-contract";
import { lte } from "drizzle-orm";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { openLibrary, openMemberships, openPurchases } from "./grants.js";
import { migrations, reports } from "./tables.js";

const reportLifetime = 24 * 60 * 60 * 1000;
const decodeProblem = Schema.decodeUnknownOption(AccessProblem, { onExcessProperty: "error" });

export default defineModule({
  name: "access",
  options: Schema.Struct({}),
  needs: [Users, Customers],
  provides: [Purchases, Memberships],
  migrations,
  layer: () =>
    Layer.merge(
      Layer.effect(Purchases, Effect.map(Database, openPurchases)),
      Layer.effect(Memberships, Effect.map(Database, openMemberships)),
    ),
  make: Effect.fnUntraced(function* () {
    const database = yield* Database;
    const { db, run } = database;
    const library = openLibrary(database, yield* Customers);
    const signedIn = Effect.flatMap(Caller, ({ user }) => user);

    return {
      site: {
        /** Everything the visitor can open, or whichever of the named resources they can. */
        resources: operation(
          Schema.NullOr(Schema.Array(Schema.String)),
          Schema.Array(Schema.String),
          Effect.fnUntraced(function* (requested) {
            const user = yield* signedIn;
            return user ? yield* library(user.id, requested) : [];
          }),
        ),
        reportProblem: operation(
          Schema.Json,
          ProblemReport,
          Effect.fnUntraced(function* (input) {
            const user = yield* signedIn;
            if (!user) return { status: "forbidden" } as const;
            // The site passes on what the browser sent, so this is a visitor's mistake.
            const problem = decodeProblem(input);
            if (Option.isNone(problem)) return { status: "invalid" } as const;
            const { resource, checkoutId = null } = problem.value;
            const granted = (yield* library(user.id, [resource])).length > 0;
            const reference = "pk_" + crypto.getRandomValues(new Uint8Array(8)).toHex();
            const expiresAt = (yield* Clock.currentTimeMillis) + reportLifetime;
            yield* run(
              db.insert(reports).values({
                reference,
                userId: user.id,
                resource,
                checkoutId: checkoutId?.toLowerCase(),
                granted,
                expiresAt,
              }),
            );
            return { status: "reported", reference, expiresAt } as const;
          }),
        ),
      },
      schedules: [
        {
          name: "delete-expired-reports",
          cron: "0 * * * *",
          timezone: "UTC",
          runInPreviews: true,
          run: Effect.fnUntraced(function* () {
            const now = yield* Clock.currentTimeMillis;
            yield* run(db.delete(reports).where(lte(reports.expiresAt, now)));
          }),
        },
      ],
    };
  }),
});
