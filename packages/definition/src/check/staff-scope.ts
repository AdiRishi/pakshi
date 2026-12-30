import { partNames } from "../site/permissions.ts";
import type { CollectionDefinition, SiteDefinition } from "../site/site.ts";
import { ownerOf } from "../wire/wire.ts";

function eligible(name: string, collection: CollectionDefinition) {
  return (
    ownerOf(name).extension === null &&
    !partNames.has(name) &&
    collection.made === "records" &&
    !collection.moderated &&
    !collection.owned &&
    collection.staff !== "hidden"
  );
}

export function checkStaffScopes({
  format,
  collections,
}: Pick<SiteDefinition, "format" | "collections">) {
  return Object.entries(collections).flatMap(([name, collection]) => {
    const { staffScope } = collection;
    if (staffScope === undefined) return [];
    const place = `${name}.staffScope`;
    if (format < 6) return [`${place} needs site format 6 or later. Rebuild the site.`];
    if (!eligible(name, collection))
      return [
        `${place} belongs on the site's unmoderated records that staff can see and visitors cannot change.`,
      ];
    const field = collection.fields[staffScope];
    if (
      typeof staffScope !== "string" ||
      field?.kind !== "reference" ||
      field.many ||
      field.optional ||
      field.staff === "hidden" ||
      Object.hasOwn(collection.showIf ?? {}, staffScope)
    )
      return [
        `${place} must name a required, visible, single reference in fields. Check "${staffScope}".`,
      ];
    if (field.whenDeleted && field.whenDeleted !== "refuse")
      return [
        `${place} needs ${staffScope} to prevent deletion of a directory record in use. Set whenDeleted to "refuse".`,
      ];
    const target = collections[field.to];
    if (!target || !eligible(field.to, target) || target.staffScope !== undefined)
      return [
        `${place} points to "${field.to}". Choose another site collection of unmoderated records that staff can see, without an owner or staffScope.`,
      ];
    return [];
  });
}
