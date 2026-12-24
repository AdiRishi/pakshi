import { Orders } from "@pakshi/order-service";
import { Payments, QuoteSource } from "@pakshi/payment-service";
import {
  Caller,
  Database,
  defineModule,
  Environment,
  handleJob,
  Jobs,
  operation,
  personInStudio,
  screen,
  Site,
  staffOperation,
  staffRequest,
} from "@pakshi/runtime";
import {
  Order,
  OrderByCheckout,
  OrderChange,
  OrderLink,
  OrderList,
  OrderLookup,
  OrderPage,
  OrderQuery,
  OrdersOptions,
  OrderUpdate,
  OwnOrderPage,
  OwnOrders,
  StaffOrder,
} from "@repo/orders-contract";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { openChanges } from "./changes.js";
import { decodeOrderExport, exportOrders } from "./export.js";
import { openPlacing } from "./placing.js";
import { openRecords } from "./records.js";
import { openRestock, Restock } from "./restock.js";
import { openStaff } from "./staff.js";
import { migrations, privateMigrations } from "./tables.js";
import { openVisitors } from "./visitors.js";

const decodeLookup = Schema.decodeUnknownOption(OrderQuery);
const decodeCheckout = Schema.decodeUnknownOption(OrderByCheckout);

export default defineModule({
  name: "orders",
  options: OrdersOptions,
  needs: [Payments],
  provides: [Orders],
  migrations,
  privateMigrations,
  permissions: {
    read: {
      label: { en: "View orders", fr: "Consulter les commandes" },
      help: {
        en: "Search orders and see customer and delivery details.",
        fr: "Rechercher les commandes et consulter les coordonnées des clients et les détails de livraison.",
      },
    },
    manage: {
      label: { en: "Manage orders", fr: "Gérer les commandes" },
      help: {
        en: "Update fulfilment, record returns and issue private order links.",
        fr: "Traiter les commandes, enregistrer les retours et créer des liens privés de suivi.",
      },
      needs: "read",
    },
  },
  layer: () =>
    Layer.effect(
      Orders,
      Effect.gen(function* () {
        const database = yield* Database;
        return openPlacing(database, openChanges(database, yield* Jobs, yield* Site));
      }),
    ),
  make: Effect.fnUntraced(function* ({ path }) {
    const database = yield* Database;
    const jobs = yield* Jobs;
    const { siteOrigin } = yield* Environment;
    const services = yield* Effect.context();
    const source = (module: string) =>
      Option.getOrNull(Context.getOption(services, QuoteSource(module)));
    /** The site's own page, which reads the order and the token from the fragment. */
    const page = URL.parse(path, siteOrigin);

    const records = openRecords(database);
    const visitors = openVisitors(database, records);
    const { restock, gaveUp, retry, resume } = openRestock(database, jobs, records, source);
    const save = openChanges(database, jobs, yield* Site);
    const payments = yield* Payments;
    const staff = openStaff(database, save, records, {
      payments,
      source,
      linkAvailable: page !== null,
    });

    const buyer = Effect.gen(function* () {
      const caller = yield* Caller;
      const user = yield* caller.user;
      if (user) return "user:" + user.id;
      const guest = yield* caller.guest;
      return guest && "guest:" + guest;
    });

    return {
      studio: [
        screen("/orders", {
          label: { en: "Orders", fr: "Commandes" },
          icon: "package",
          permission: ["read", "manage"],
        }),
      ],
      site: {
        /** The site passes on what the visitor's address says, so a wrong ID finds nothing. */
        get: operation(
          Schema.Json,
          Schema.NullOr(Order),
          Effect.fnUntraced(function* (input) {
            const query = decodeLookup(input);
            return Option.isNone(query) ? null : yield* visitors.get(query.value, yield* buyer);
          }),
        ),
        byCheckout: operation(
          Schema.Json,
          Schema.NullOr(Order),
          Effect.fnUntraced(function* (input) {
            const query = decodeCheckout(input);
            return Option.isNone(query)
              ? null
              : yield* visitors.byCheckout(query.value, yield* buyer);
          }),
        ),
        list: operation(
          OwnOrders,
          OwnOrderPage,
          Effect.fnUntraced(function* (query) {
            return yield* visitors.list(query, yield* buyer);
          }),
        ),
      },
      jobs: [
        handleJob(
          Restock,
          ({ payload }) => restock(payload.orderId),
          ({ id, payload }) => Effect.asVoid(gaveUp(payload.orderId, id)),
        ),
      ],
      schedules: [
        {
          name: "return-waiting-goods",
          cron: "0 * * * *",
          timeZone: "UTC",
          run: () => resume,
        },
      ],
      staffHttp: {
        export: staffRequest({
          permission: ["read", "manage"],
          run: (request) =>
            Effect.flatMap(decodeOrderExport(request), (query) =>
              exportOrders(records, payments, query),
            ),
        }),
      },
      staff: {
        list: staffOperation({
          permission: ["read", "manage"],
          input: OrderList,
          output: OrderPage,
          run: staff.list,
        }),
        get: staffOperation({
          permission: ["read", "manage"],
          input: OrderLookup,
          output: Schema.NullOr(StaffOrder),
          run: ({ orderId }) => staff.get(orderId),
        }),
        update: staffOperation({
          permission: "manage",
          input: OrderChange,
          output: OrderUpdate,
          run: (change) => Effect.andThen(personInStudio, staff.update(change)),
        }),
        issueLink: staffOperation({
          permission: "manage",
          input: OrderLookup,
          output: Schema.NullOr(OrderLink),
          run: Effect.fnUntraced(function* ({ orderId }) {
            yield* personInStudio;
            const link = page && (yield* visitors.issueLink(orderId));
            if (!link) return null;
            const { token, expiresAt } = link;
            const url = new URL(page);
            url.hash = new URLSearchParams({ order: orderId, token }).toString();
            return { orderId, url: url.href, expiresAt };
          }),
        }),
        restock: staffOperation({
          permission: "manage",
          input: OrderLookup,
          output: Schema.Struct({ started: Schema.Boolean }),
          run: ({ orderId }) =>
            Effect.andThen(
              personInStudio,
              Effect.map(retry(orderId), (started) => ({ started })),
            ),
        }),
      },
    };
  }),
});
