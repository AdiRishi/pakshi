import { checkAudiences } from "./check/audiences.ts";
import { checkJoin, checkLanguages, checkSecrets, checkTimeZone } from "./check/basics.ts";
import { checkCapacity } from "./check/capacity.ts";
import { checkDeleting } from "./check/deleting.ts";
import { checkEmails, checkReply } from "./check/email.ts";
import { checkAnalytics, checkEvents } from "./check/events.ts";
import { checkFields } from "./check/fields.ts";
import { checkLook } from "./check/look.ts";
import { checkMenus } from "./check/menus.ts";
import { checkNames } from "./check/names.ts";
import { checkPath } from "./check/path.ts";
import { checkCurrencyFrom } from "./check/payments.ts";
import { checkPermissions } from "./check/permissions.ts";
import { checkRetain } from "./check/retain.ts";
import { checkSchedule } from "./check/schedule.ts";
import { checkSearch } from "./check/search.ts";
import { checkShop } from "./check/shop.ts";
import { checkShowIf } from "./check/show-if.ts";
import { checkStaffScopes } from "./check/staff-scope.ts";
import { checkStudio } from "./check/studio.ts";
import { checkTodo } from "./check/todo.ts";
import { checkViews } from "./check/views.ts";
import { checkWebhooks } from "./check/webhooks.ts";
import { isPrivate } from "./fields/fields.ts";
import { findSameLabel } from "./fields/labels.ts";
import { isOfShop } from "./site/shop.ts";
import type { CollectionDefinition, SiteDefinition } from "./site/site.ts";

export { checkAudiences } from "./check/audiences.ts";
export { emailLabels, emailUrl, strayBraces } from "./check/email.ts";
export type { FirstWordOfPakshi } from "./check/events.ts";
export { checkProvider, checkProviders } from "./check/payments.ts";
export { menusWithoutLanguage } from "./check/menus.ts";
export { includedName } from "./check/included-name.ts";
export { isFontNames } from "./check/look.ts";
export { checkPermissions } from "./check/permissions.ts";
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
    ...checkStaffScopes(site),
    ...written.flatMap(([name, collection]) => [
      ...checkNames(name, collection),
      ...checkOwner(name, collection, site),
      ...checkReaders(name, collection),
      ...checkModerated(name, collection),
      ...checkFields(name, collection.fields, site, collection.made),
      ...checkPath(name, collection),
      ...checkCapacity(name, collection, site),
      ...checkShowIf(name, collection),
      ...checkTodo(name, collection),
      ...checkViews(name, collection),
      ...checkRetain(name, collection),
      ...checkReply(name, collection, site),
    ]),
    ...checkLabels(site),
    ...checkDeleting(site),
    ...checkFields("accounts", site.accounts?.fields ?? {}, site, null),
    ...checkCurrencyFrom(site),
    ...checkSearch(site),
    ...checkShop(site),
    ...checkLook(site),
    ...checkMenus(site),
    ...checkStudio(site),
    ...checkPermissions(site),
    ...checkAudiences(site),
    ...checkEmails(site),
    ...checkEvents(site),
    ...checkAnalytics(site),
    ...checkWebhooks(site),
    ...(site.handlers?.actions ?? []).flatMap(({ collection, name, input }) =>
      checkFields(`${collection}.${name}.input`, input, site, "action"),
    ),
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

function checkModerated(
  collection: string,
  { fields, moderated = false, staff }: CollectionDefinition,
): readonly string[] {
  if (moderated === false) return [];
  const except = moderated === true ? [] : moderated.except;
  return [
    ...except
      .filter((name) => !fields[name])
      .map(
        (name) => `${collection}.moderated names "${name}" in except, and there is no such field.`,
      ),
    ...Object.entries(fields)
      .filter(
        ([name, field]) =>
          "staff" in field &&
          field.staff === "hidden" &&
          !isPrivate(field) &&
          !except.includes(name),
      )
      .map(
        ([name]) =>
          `${collection}.${name} is hidden from staff, so nobody could read it before they approve it. Name it in except: \`moderated: { except: ${JSON.stringify([...except, name])} }\`.`,
      ),
    ...(fields["moderation"]
      ? [
          `${collection}.moderation is the name of what Pakshi says about approving. Choose another name for this field.`,
        ]
      : []),
    ...(staff === "hidden"
      ? [
          `${collection} has moderated and staff: "hidden", so nobody could approve its records. Remove one of the two.`,
        ]
      : []),
  ];
}

function checkOwner(collection: string, { owned }: CollectionDefinition, site: Checked) {
  return owned && !site.accounts
    ? [
        `${collection} has owned: true, and the site has no accounts. Add accounts: { join: "anyone" }.`,
      ]
    : [];
}
