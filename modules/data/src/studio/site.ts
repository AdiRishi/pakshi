import {
  changeWithin,
  type FieldDefinition,
  type Fields,
  isOfShop,
  labelOf,
  type Needs,
  navigationFor,
  type Permission,
  permissionOn,
  opensPage,
  shopCurrency,
  type StudioMenuEntry,
  type StudioMenuItem,
  type StudioPage,
  studioPages,
} from "@repo/definition";
import { holdsMoney, isComparable, isMoney } from "@repo/fields";
import { permissionsOf } from "@repo/module/contract";
import {
  asksForCode,
  Call,
  checkRights,
  mayDo,
  mayWork,
  seesAmounts,
  Site,
  type StaffAccess,
  staffRefusal,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { allowedActions } from "../actions/actions.ts";
import { Collections } from "../schema/collections.ts";
import { type Collection, fieldsOf } from "../schema/layout.ts";
import { forStaff } from "../texts/staff/index.ts";
import { titleOf } from "../titles/title.ts";
import { isModerated } from "../writing/moderation.ts";
import { neededToSeeAll } from "../writing/readers.ts";
import { audiencesFor } from "./audiences.ts";
import { columnsFor, filtersFor } from "./columns.ts";
import { allowed, canSetScope, isForContent, isForStaff } from "./find.ts";

/** Everything that Studio needs to know about the site to draw its menu and its screens. */
export const openStudio = Effect.fn("studio.open")(function* () {
  const call = yield* Call;
  const { staff, release } = call;
  const {
    name,
    timeZone,
    languages,
    handlers,
    accounts,
    payments,
    shop,
    menus = {},
    webhooks = {},
    studio,
  } = release.definition;
  const { menu, opensOn } = navigationFor(studio, staff?.role);
  const has = (needs: Needs) => mayDo(staff, needs);
  const all = yield* Collections.forStaff;
  const whole = yield* Collections.all;
  const theirs = [...all.values()].filter(
    (collection) =>
      isForStaff(collection) &&
      mayWork(staff, permissionOn(collection.name, "read"), collection.staffScope?.directory),
  );

  const currency = shopCurrency(payments);

  const seen = {
    languages,
    accounts,
    payments,
    shop,
    menus,
    collections: theirs.map((one) => one.definition),
  };
  const opens = (page: StudioPage) => opensPage(page, seen, has);
  /** Nobody hears the name of something that they may not see, or of a group that has only such. */
  const pages = (handlers.pages ?? []).filter(({ needs }) => has(needs));
  const isTheirs = (item: StudioMenuItem) => {
    if (typeof item === "string") return opens(item);
    if ("page" in item) return pages.some(({ name }) => name === item.page);
    return "report" in item
      ? handlers.reports.some((report) => report.name === item.report && has(report.needs))
      : theirs.some((collection) => collection.name === item.collection);
  };
  const entriesFor = (entry: StudioMenuEntry): readonly StudioMenuEntry[] => {
    if (typeof entry === "string" || !("group" in entry)) return isTheirs(entry) ? [entry] : [];
    const items = entry.items.filter(isTheirs);
    return items.length ? [{ ...entry, items }] : [];
  };

  const { join = null, fields: known = {}, required = [] } = accounts ?? {};

  return {
    name,
    address: (yield* Site).address,
    timeZone,
    languages,
    audiences: (yield* audiencesFor(call, all)).map(({ audience: { name, label, input } }) => ({
      name,
      label,
      input,
    })),
    collections: theirs.map((collection) => {
      const { definition } = collection;
      const exclusiveEnds = definition.capacity?.flatMap(({ during }) =>
        during && definition.fields[during[0]]?.kind === "date" ? [during] : [],
      );
      const givesAll = neededToSeeAll(release.definition, whole.get(collection.name) ?? collection);
      return {
        name: collection.name,
        label: labelOf(collection.name, definition),
        made: definition.made,
        fields: fieldsFor(
          collection,
          has,
          seesAmounts(call),
          givesAll.find((one) => !has(one)),
        ),
        path: definition.path ?? null,
        owned: definition.owned === true,
        showIf: definition.showIf ?? {},
        title: titleOf(all, collection)?.own.name ?? null,
        columns: columnsFor(all, collection),
        filters: filtersFor(collection, seesAmounts(call)),
        todo: definition.todo ?? null,
        views: definition.views ?? [],
        ...(exclusiveEnds?.length && { exclusiveEnds }),
        moderated: isModerated(collection),
        ...canDo(collection, staff),
        actions: allowedActions(collection, handlers, staff).map(
          ({ name, label, confirm = null, needs, input }) => ({
            name,
            label,
            confirm,
            needsCode: permissionsOf(needs).some(asksForCode),
            input,
          }),
        ),
      };
    }),
    accounts:
      has("people.read") && (accounts || shop)
        ? {
            join,
            // An amount that they don't see isn't in the answers either.
            fields: Object.fromEntries(
              Object.entries(known).filter(([, one]) => seesAmounts(call) || !isMoney(one)),
            ),
            required,
            hasMemberships: payments !== undefined,
            filters: Object.entries(known).flatMap(([field, one]) =>
              isComparable(one) && (seesAmounts(call) || !holdsMoney(one)) ? [field] : [],
            ),
            opens: theirs
              .filter(
                (one) =>
                  join !== null &&
                  !["single", "form"].includes(one.definition.made) &&
                  !isOfShop(one.name),
              )
              .map(({ name: collection, definition }) => ({
                collection,
                label: labelOf(collection, definition),
              })),
          }
        : null,
    payments: has("payments.read") && payments !== undefined,
    currencies: has("payments.read") ? Object.keys(payments?.currencies ?? {}) : [],
    invoices: (payments?.tax ?? shop) !== undefined,
    webhooks: has("settings.edit") && Object.keys(webhooks).length > 0,
    tax: has("payments.read") ? (payments?.tax ?? null) : null,
    shop:
      shop && currency !== undefined
        ? {
            currency,
            deliverTo: shop.deliverTo,
            hasCouriers: Object.keys(shop.couriers ?? {}).length > 0,
          }
        : null,
    menus: has("website.read")
      ? Object.entries(menus).map(([name, { label }]) => ({ name, label }))
      : [],
    reports: handlers.reports.flatMap((report) =>
      has(report.needs)
        ? [
            {
              name: report.name,
              label: report.label,
              help: report.help ?? null,
              needs: permissionsOf(report.needs),
              columns: report.columns,
            },
          ]
        : [],
    ),
    pages: pages.map(({ name, label, needs }) => ({ name, label, needs: permissionsOf(needs) })),
    tiles: (handlers.tiles ?? []).flatMap(({ name, label, needs }) =>
      has(needs) ? [{ name, label }] : [],
    ),
    names: Object.fromEntries(
      studioPages.flatMap((page) => {
        const named = studio?.names?.[page];
        return named !== undefined && opens(page) ? [[page, named]] : [];
      }),
    ),
    replace: (studio?.replace ?? []).filter(
      ({ screen, page }) => isTheirs(screen) && isTheirs({ page }),
    ),
    menu: menu?.flatMap(entriesFor) ?? null,
    opensOn: opensOn !== null && isTheirs(opensOn) ? opensOn : null,
  };
});

export const openStudioPage = Effect.fn("studio.page")(function* ({ name }: { name: string }) {
  const { release, staff } = yield* Call;
  const page = release.definition.handlers.pages?.find((one) => one.name === name);
  if (!page || !staff) return yield* staffRefusal("not_found", forStaff.said("page.gone"));
  yield* checkRights(staff, page.needs);
  const code = (yield* Site).studioPages?.[name];
  if (typeof code !== "string")
    return yield* staffRefusal("not_found", forStaff.said("page.missing"));
  return code;
});

/** What the collection allows and their role as well. */
function canDo(collection: Collection, staff: StaffAccess | null) {
  const { name, staffScope } = collection;
  const { create, change, delete: remove, changeQuestions } = allowed(collection);
  const edits = mayWork(staff, permissionOn(name, "edit"), staffScope?.directory);
  return {
    ...(staffScope && {
      staffScope: staffScope.name,
      canOnSome: { change: change && edits, delete: remove && edits },
    }),
    can: {
      create: create && edits && (!staffScope || canSetScope(collection, staff)),
      change: !staffScope && change && edits,
      delete: !staffScope && remove && edits,
      changeQuestions: changeQuestions && edits,
      publish:
        (isForContent(collection) || isModerated(collection)) &&
        mayDo(staff, permissionOn(name, "publish")),
    },
  };
}

/**
 * The fields as this person can use them. One that they can't change has `staff: "read"`, and says in
 * `changeNeeds` what it would take. `toNameReaders` is what they lack to choose who reads a record.
 */
function fieldsFor(
  collection: Collection,
  has: (needs: Needs) => boolean,
  seesMoney: boolean,
  toNameReaders: Permission | undefined,
): Fields {
  const needsAll = isForContent(collection) ? permissionOn(collection.name, "edit") : undefined;
  const lock = (field: FieldDefinition, needed: Permission): FieldDefinition =>
    field.kind === "slug" || field.kind === "privateLink"
      ? field
      : { ...field, staff: "read", changeNeeds: needed };
  const forThem = (fields: Fields): Fields =>
    Object.fromEntries(
      Object.entries(fields).map(([name, field]): [string, FieldDefinition] => {
        const needed = [needsAll, "changeNeeds" in field ? field.changeNeeds : undefined].find(
          (one) => one !== undefined && !has(one),
        );
        if (needed !== undefined) return [name, lock(field, needed)];
        if (isMoney(field) && !seesMoney) return [name, lock(field, "payments.read")];
        return [name, changeWithin(field, forThem)];
      }),
    );
  const fields = forThem(fieldsOf(collection.definition));
  if (toNameReaders === undefined) return fields;
  const readers = (collection.definition.readers ?? []).flatMap((name) => {
    const field = fields[name];
    return field ? [[name, lock(field, toNameReaders)] as const] : [];
  });
  return { ...fields, ...Object.fromEntries(readers) };
}
