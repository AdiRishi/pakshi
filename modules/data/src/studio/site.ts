import { isOfShop, labelOf, shopCurrency } from "@repo/definition";
import { Call, Site } from "@repo/runtime";
import * as Effect from "effect/Effect";

import { actionsOn } from "../actions/actions.ts";
import { Collections } from "../schema/collections.ts";
import { fieldsOf } from "../schema/layout.ts";
import { titleOf } from "../titles/title.ts";
import { columnsFor, filtersFor } from "./columns.ts";
import { allowed, isForContent, isForRecords } from "./find.ts";

/** Everything that Studio needs to know about the site to draw its menu and its screens. */
export const openStudio = Effect.fn("studio.open")(function* () {
  const { staff, release } = yield* Call;
  const { name, timeZone, languages, handlers, accounts, payments, shop } = release.definition;
  const has = (area: "content" | "records" | "money") => staff?.areas.includes(area) === true;
  const all = yield* (yield* Collections).all;
  const theirs = [...all.values()].filter(
    (collection) =>
      (has("content") && isForContent(collection)) || (has("records") && isForRecords(collection)),
  );

  const currency = shopCurrency(payments);

  return {
    name,
    address: (yield* Site).address,
    timeZone,
    languages,
    collections: theirs.map((collection) => {
      const { definition } = collection;
      return {
        name: collection.name,
        label: labelOf(collection.name, definition),
        made: definition.made,
        fields: fieldsOf(definition),
        path: definition.path ?? null,
        owned: definition.owned === true,
        showIf: definition.showIf ?? {},
        title: titleOf(all, collection)?.own.name ?? null,
        columns: columnsFor(all, collection),
        filters: filtersFor(collection),
        waiting: definition.waiting ?? null,
        can: allowed(collection),
        actions: actionsOn(collection, handlers).map((action) => ({
          name: action.name,
          label: action.label,
          confirm: action.confirm ?? null,
          input: action.input,
        })),
      };
    }),
    accounts:
      has("records") && accounts
        ? {
            join: accounts.join,
            fields: accounts.fields,
            opens: [...all.values()]
              .filter(
                (one) => !["single", "form"].includes(one.definition.made) && !isOfShop(one.name),
              )
              .map(({ name: collection, definition }) => ({
                collection,
                label: labelOf(collection, definition),
              })),
          }
        : null,
    payments: has("money") && payments !== undefined,
    shop: shop && currency !== undefined ? { currency, deliverTo: shop.deliverTo } : null,
    reports: has("records")
      ? handlers.reports.map((report) => ({
          name: report.name,
          label: report.label,
          help: report.help ?? null,
          columns: report.columns,
        }))
      : [],
  };
});
