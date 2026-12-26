import { checkJoin, checkLanguages, checkSecrets, checkTimeZone } from "./check/basics.ts";
import { checkCapacity } from "./check/capacity.ts";
import { checkDeleting } from "./check/deleting.ts";
import { checkEvents } from "./check/events.ts";
import { checkFields } from "./check/fields.ts";
import { checkLook } from "./check/look.ts";
import { checkMenus } from "./check/menus.ts";
import { checkNames } from "./check/names.ts";
import { checkPath } from "./check/path.ts";
import { checkPermissions } from "./check/permissions.ts";
import { checkRetain } from "./check/retain.ts";
import { checkSchedule } from "./check/schedule.ts";
import { checkShop } from "./check/shop.ts";
import { checkShowIf } from "./check/show-if.ts";
import { checkStudio } from "./check/studio.ts";
import { checkTodo } from "./check/todo.ts";
import { checkViews } from "./check/views.ts";
import { findSameLabel } from "./fields/labels.ts";
import { isOfShop } from "./site/shop.ts";
import type { CollectionDefinition, SiteDefinition } from "./site/site.ts";

export type { FirstWordOfPakshi } from "./check/events.ts";
export { checkProvider, checkProviders } from "./check/payments.ts";
export { menusWithoutLanguage } from "./check/menus.ts";
export { includedName } from "./check/included-name.ts";
export { isFontNames } from "./check/look.ts";
export { checkSchedule } from "./check/schedule.ts";

/** A site knows its handlers only once their files have run. */
type Checked = Omit<SiteDefinition, "handlers"> & Partial<Pick<SiteDefinition, "handlers">>;

/**
 * One line for each mistake that the types can't see, with what to do about it. The site asks when it
 * starts, and the Runtime before it prepares a release, so both know the same mistakes.
 */
export function checkDefinition(site: Checked): readonly string[] {
  // Pakshi made those of the shop, and `checkShop` knows what the site wrote for them.
  const written = Object.entries(site.collections).filter(([name]) => !isOfShop(name));
  return [
    ...checkTimeZone(site),
    ...checkLanguages(site),
    ...checkSecrets(site),
    ...checkJoin(site),
    ...written.flatMap(([name, collection]) => [
      ...checkNames(name, collection),
      ...checkOwner(name, collection, site),
      ...checkReaders(name, collection),
      ...checkFields(name, collection.fields, site, collection.made),
      ...checkPath(name, collection),
      ...checkCapacity(name, collection, site),
      ...checkShowIf(name, collection),
      ...checkTodo(name, collection),
      ...checkViews(name, collection),
      ...checkRetain(name, collection),
    ]),
    ...checkLabels(site),
    ...checkDeleting(site),
    ...checkFields("accounts", site.accounts?.fields ?? {}, site, null),
    ...checkShop(site),
    ...checkLook(site),
    ...checkMenus(site),
    ...checkStudio(site),
    ...checkPermissions(site),
    ...checkEvents(site),
    ...(site.handlers?.jobs ?? []).flatMap(({ name, cron }) => checkSchedule(name, cron)),
  ];
}

const checkLabels = ({ collections }: Checked) =>
  findSameLabel(collections).map(({ name, before, label }) => {
    const other = isOfShop(before)
      ? "a list of the shop"
      : before.includes("/")
        ? "a list of an extension"
        : before;
    return `${name} and ${other} are both called "${label}", so staff can't tell them apart in Studio. Give ${name} another label.`;
  });

const checkReaders = (collection: string, { fields, readers = [] }: CollectionDefinition) =>
  readers
    .filter((name) => fields[name]?.kind !== "account")
    .map(
      (name) =>
        `${collection}.readers names "${name}", and ${collection} has no field.account() with this name.`,
    );

function checkOwner(collection: string, { owned }: CollectionDefinition, site: Checked) {
  return owned && !site.accounts
    ? [
        `${collection} has owned: true, and the site has no accounts. Add accounts: { join: "anyone" }.`,
      ]
    : [];
}
