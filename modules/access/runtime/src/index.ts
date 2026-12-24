import { Memberships, Openings, Purchases } from "@pakshi/access-service";
import { Customers, openPeople } from "@pakshi/customer-service";
import { Payments } from "@pakshi/payment-service";
import { Caller, Database, defineModule, group, operation, Users } from "@pakshi/runtime";
import { AccessProblem, ProblemReport } from "@repo/access-contract";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { openMemberships, openNow, openPurchases, Shelf } from "./grants.js";
import { peoplePage } from "./people-page.js";
import { openReports } from "./reports.js";
import { openResources } from "./resources.js";
import { migrations } from "./tables.js";

const decodeProblem = Schema.decodeUnknownOption(AccessProblem, { onExcessProperty: "error" });

export default defineModule({
  name: "access",
  options: Schema.Struct({}),
  needs: [Users, Customers],
  provides: [Shelf, Purchases, Memberships, Openings],
  migrations,
  permissions: {
    read: {
      label: { en: "See who can open what", fr: "Voir qui a accès à quoi" },
      help: {
        en: "Everyone's paid and given access with their email address, and the problems that visitors reported.",
        fr: "Les accès achetés ou offerts de chacun avec son adresse e-mail, et les problèmes signalés par les visiteurs.",
      },
    },
    manage: {
      label: { en: "Give and end access", fr: "Donner et retirer des accès" },
      help: {
        en: "Ending something that was bought refunds nothing.",
        fr: "Mettre fin à un accès acheté ne rembourse rien.",
      },
      needs: "read",
    },
  },
  layer: () =>
    Layer.mergeAll(
      Layer.effect(
        Purchases,
        Effect.gen(function* () {
          return openPurchases(yield* Database, yield* Shelf);
        }),
      ),
      Layer.effect(Memberships, Effect.map(Database, openMemberships)),
      Layer.effect(
        Openings,
        Effect.map(Database, (database) => ({ open: openNow(database) })),
      ),
    ).pipe(Layer.provideMerge(Layer.sync(Shelf, () => ({ goods: [] })))),
  make: Effect.fnUntraced(function* () {
    const database = yield* Database;
    const customers = yield* Customers;
    const people = openPeople(yield* Users, customers);
    const read = openNow(database);
    /** What this account can open now, out of `requested` or out of all there is. */
    const library = Effect.fnUntraced(function* (
      userId: string,
      requested: readonly string[] | null,
    ) {
      const customerId = yield* customers.lookup(userId);
      return customerId === null ? new Set<string>() : yield* read(customerId, requested);
    });
    const resources = openResources(database, yield* Shelf);
    const payments = Option.getOrNull(yield* Effect.serviceOption(Payments));
    const reports = openReports(database, { customers, people, library, resources, payments });
    const signedIn = Effect.flatMap(Caller, ({ user }) => user);

    return {
      studio: [
        group("access", { label: { en: "Access", fr: "Accès" }, icon: "ticket" }, [
          peoplePage(database, people, resources),
          reports.studio,
        ]),
      ],
      site: {
        /** Everything the visitor can open, or whichever of the named resources they can. */
        resources: operation(
          Schema.NullOr(Schema.Array(Schema.String)),
          Schema.Array(Schema.String),
          Effect.fnUntraced(function* (requested) {
            const user = yield* signedIn;
            return user ? [...(yield* library(user.id, requested))] : [];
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
            const report = yield* reports.save(user.id, problem.value);
            return report
              ? ({ status: "reported", ...report } as const)
              : ({ status: "invalid" } as const);
          }),
        ),
      },
      schedules: [
        {
          name: "delete-expired-reports",
          cron: "0 * * * *",
          timeZone: "UTC",
          run: () => reports.cleanUp,
        },
      ],
    };
  }),
});
