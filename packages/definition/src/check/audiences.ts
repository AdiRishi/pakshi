import type { CollectionDefinition, Handlers, SiteDefinition } from "../site/site.ts";
import { nameWithOwner, ownerOf } from "../wire/wire.ts";
import { checkFields } from "./fields.ts";
import { findTwice } from "./find.ts";

type Audience = NonNullable<Handlers["audiences"]>[number];

export function checkAudiences(
  site: Pick<SiteDefinition, "collections" | "languages" | "accounts" | "extensions"> & {
    readonly handlers?: Handlers;
  },
) {
  const audiences = site.handlers?.audiences ?? [];
  const twice = findTwice(audiences.map(({ name }) => name));
  return [
    ...(twice === undefined ? [] : [`Two audiences have the name "${twice}". Rename one of them.`]),
    ...audiences.flatMap((audience) => {
      const { name, label, input, needs } = audience;
      const owner = ownerOf(name);
      const place = `Audience "${name}"`;
      if (
        !owner.name.trim() ||
        name !== nameWithOwner(owner.name, owner.extension) ||
        (owner.extension !== null && !site.extensions?.some(({ id }) => id === owner.extension))
      )
        return [`${place} needs a name from the site or one of its extensions.`];
      if (!label.trim()) return [`${place} needs a label that staff can read.`];
      if (!needs.length) return [`${place} needs a permission. Write "any staff" for everyone.`];
      const collections = Object.fromEntries(
        Object.entries(site.collections).filter(
          ([key, source]) =>
            source.staff !== "hidden" && ownerOf(key).extension === owner.extension,
        ),
      );
      return [
        ...checkFields(`${place}.input`, input, { ...site, collections }, null),
        ...checkDestination(audience, collections),
      ];
    }),
  ];
}

function checkDestination(audience: Audience, collections: SiteDefinition["collections"]) {
  if (audience.kind === "custom") return [];
  const { name, collection, to } = audience;
  const source = collections[collection];
  if (source?.made !== "records" && source?.made !== "form")
    return [
      `Audience "${name}" needs its own records or form that staff can see. Check "${collection}".`,
    ];
  if (isDestination(source, to)) return [];
  return [
    `Audience "${name}" can't use ${collection}.${to}. Choose a non-private email or account field that staff can read, or accountId for an owned collection.`,
  ];
}

function isDestination(source: CollectionDefinition, to: string) {
  if (to === "accountId") return source.made === "records" && source.owned;
  const field = source.fields[to];
  return (
    (field?.kind === "account" || (field?.kind === "text" && field.format === "email")) &&
    field.staff !== "hidden" &&
    !("private" in field && field.private)
  );
}
