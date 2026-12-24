import { Memberships } from "@pakshi/access-service";
import { Customers, openPeople } from "@pakshi/customer-service";
import { Caller, Database, defineModule, group, operation, Users } from "@pakshi/runtime";
import { Passes } from "@pakshi/subscription-service";
import { Pass } from "@repo/subscriptions-contract";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { passPage } from "./pass-page.js";
import { openPasses, openPeriods, openVisitorPasses, Plans } from "./passes.js";
import { migrations } from "./tables.js";

export default defineModule({
  name: "subscriptions",
  options: Schema.Struct({}),
  needs: [Users, Customers, Memberships],
  provides: [Plans, Passes],
  migrations,
  permissions: {
    read: {
      label: { en: "See passes", fr: "Voir les abonnements" },
      help: {
        en: "Everyone's passes with their email address.",
        fr: "Les abonnements de chacun avec son adresse e-mail.",
      },
    },
    manage: {
      label: { en: "Give and end passes", fr: "Offrir et terminer des abonnements" },
      help: {
        en: "Ending a pass that was bought refunds nothing.",
        fr: "Mettre fin à un abonnement acheté ne rembourse rien.",
      },
      needs: "read",
    },
  },
  layer: () =>
    Layer.effect(
      Passes,
      Effect.gen(function* () {
        const database = yield* Database;
        const record = openPeriods(database, yield* Memberships);
        return openPasses(database, record, yield* Plans);
      }),
    ).pipe(Layer.provideMerge(Layer.sync(Plans, () => ({ sold: [] })))),
  make: Effect.fnUntraced(function* () {
    const customers = yield* Customers;
    const database = yield* Database;
    const access = yield* Memberships;
    const people = openPeople(yield* Users, customers);
    const record = openPeriods(database, access);
    const { list, cancelAtPeriodEnd } = openVisitorPasses(database);
    /** Looks the customer up without creating one, so a visitor who bought nothing has no record. */
    const customer = Effect.gen(function* () {
      const user = yield* (yield* Caller).user;
      return user && (yield* customers.lookup(user.id));
    });

    return {
      studio: [
        group("access", { label: { en: "Access", fr: "Accès" }, icon: "ticket" }, [
          passPage(database, { access, people, plans: yield* Plans, record }),
        ]),
      ],
      site: {
        list: operation(
          Schema.Null,
          Schema.Array(Pass),
          Effect.fnUntraced(function* () {
            const customerId = yield* customer;
            return customerId ? yield* list(customerId) : [];
          }),
        ),
        cancelAtPeriodEnd: operation(
          Schema.String,
          Schema.Boolean,
          Effect.fnUntraced(function* (agreementId) {
            const customerId = yield* customer;
            return customerId !== null && (yield* cancelAtPeriodEnd(customerId, agreementId));
          }),
        ),
      },
    };
  }),
});
