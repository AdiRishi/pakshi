import type { FieldDefinition, Fields } from "./fields.ts";
import type { CollectionDefinition, SiteDefinition } from "./site.ts";

/** One line for each mistake that the types can't see, with what to do about it. */
export function checkDefinition(site: SiteDefinition): readonly string[] {
  return [
    ...checkLanguages(site),
    ...Object.entries(site.collections).flatMap(([name, collection]) => [
      ...checkNames(name, collection),
      ...checkOwner(name, collection, site),
      ...checkFields(name, collection, site),
      ...checkPath(name, collection),
      ...checkCapacity(name, collection, site),
      ...checkShowIf(name, collection),
    ]),
    ...checkDeleting(site),
  ];
}

const isWrittenByStaff = ({ made }: CollectionDefinition) =>
  made === "content" || made === "single";

function checkLanguages({ languages }: SiteDefinition) {
  const problems = languages.flatMap((language) => {
    try {
      Intl.getCanonicalLocales(language);
      return [];
    } catch {
      return [
        `languages has "${language}", which isn't a language. Write it as in "en" or "en-GB".`,
      ];
    }
  });
  const twice = languages.find((language, index) => languages.indexOf(language) !== index);
  return twice === undefined
    ? problems
    : [...problems, `languages has "${twice}" twice. Remove one of them.`];
}

const isName = (name: string) => /^[a-z][a-z0-9_]*$/iu.test(name);
/** What Pakshi itself adds to every entry or record. */
const taken = new Set([
  "id",
  "version",
  "createdAt",
  "updatedAt",
  "publishedAt",
  "languages",
  "accountId",
  "paymentId",
  "account",
  "url",
  "seo",
]);

/** What `include` calls the entry that a reference points at, as in `courseId` and `course`. */
export function includedName(name: string, field: FieldDefinition): string | undefined {
  if (field.kind !== "reference") return undefined;
  if (field.many) return /^(.+)Ids$/u.exec(name)?.[1]?.concat("s");
  return /^(.+)Id$/u.exec(name)?.[1];
}

function checkNames(collection: string, { fields, made, staffQuestions }: CollectionDefinition) {
  const problems = [];
  if (!isName(collection.split("/").at(-1) ?? ""))
    problems.push(`"${collection}" can't be the name of a collection. Use letters and numbers.`);
  if (made === "form" && staffQuestions && "answers" in fields)
    problems.push(
      `${collection}.answers has the name under which Pakshi keeps the answers to staff's questions. Choose another name.`,
    );
  for (const [name, field] of Object.entries(fields)) {
    if (!isName(name))
      problems.push(`"${name}" can't be a field of ${collection}. Use letters and numbers.`);
    if (taken.has(name))
      problems.push(
        `${collection}.${name} has a name that Pakshi uses itself. Choose another name.`,
      );
    const included = includedName(name, field);
    if (included !== undefined && included in fields)
      problems.push(
        `${collection}.${included} has the name under which include adds what ${name} points at. Choose another name.`,
      );
  }
  return problems;
}

function checkOwner(collection: string, { owned }: CollectionDefinition, site: SiteDefinition) {
  return owned && !site.accounts
    ? [
        `${collection} has owned: true, and the site has no accounts. Add accounts: { join: "anyone" }.`,
      ]
    : [];
}

function checkFields(name: string, collection: CollectionDefinition, site: SiteDefinition) {
  const visit = (fields: Fields, path: string, nested: boolean): string[] =>
    Object.entries(fields).flatMap(([key, field]) => {
      const place = `${path}.${key}`;
      return [
        ...checkField(place, field, fields, collection, site),
        ...(nested ? checkNested(place, field) : []),
        ...(field.kind === "list" ? visit(field.fields, place, true) : []),
        ...(field.kind === "blocks"
          ? Object.entries(field.types).flatMap(([type, inside]) =>
              visit(inside, `${place}.${type}`, true),
            )
          : []),
      ];
    });
  return visit(collection.fields, name, false);
}

function checkField(
  place: string,
  field: FieldDefinition,
  siblings: Fields,
  collection: CollectionDefinition,
  site: SiteDefinition,
): string[] {
  const problems = [];
  if ("translated" in field && field.translated && !isWrittenByStaff(collection))
    problems.push(
      `${place} is translated, and only content and single have languages. Remove translated.`,
    );
  switch (field.kind) {
    case "reference":
      if (!Object.hasOwn(site.collections, field.to))
        problems.push(
          `${place} points at "${field.to}", which isn't in data. It has ${Object.keys(site.collections).join(", ")}.`,
        );
      break;
    case "slug":
      if (siblings[field.from]?.kind !== "text")
        problems.push(
          `${place} is made from "${field.from}", which isn't a text field beside it. Name one in from.`,
        );
      if (collection.made === "form")
        problems.push(`${place} is a slug, and a form has no pages. Remove it.`);
      break;
    case "transcript":
      if (field.from !== undefined && siblings[field.from]?.kind !== "file")
        problems.push(
          `${place} is made from "${field.from}", which isn't a file field beside it. Name one in from.`,
        );
      break;
    case "privateLink":
      if (!field.path.includes("$token"))
        problems.push(`${place} needs $token in its path, as in "/bookings/$token".`);
      if (isWrittenByStaff(collection))
        problems.push(
          `${place} is a private link, and those are for records and forms. Remove it.`,
        );
      break;
    default:
  }
  return problems;
}

function checkNested(place: string, field: FieldDefinition) {
  if (field.kind === "slug" || field.kind === "privateLink")
    return [`${place} is a ${field.kind} inside a list. Put it beside the list.`];
  if (
    field.kind === "reference" &&
    field.whenDeleted !== undefined &&
    field.whenDeleted !== "refuse"
  )
    return [
      `${place} has whenDeleted: "${field.whenDeleted}", which doesn't work inside a list. Put the reference beside the list, or leave whenDeleted out.`,
    ];
  return [];
}

function checkPath(name: string, { made, path, fields }: CollectionDefinition) {
  if (path === undefined) return [];
  const words = [...path.matchAll(/\$(\w+)/gu)].flatMap(([, word]) => word ?? []);
  const slugs = Object.keys(fields).filter((field) => fields[field]?.kind === "slug");
  const problems = words
    .filter((word) => word !== "language" && !slugs.includes(word))
    .map(
      (word) =>
        `The path of ${name} has $${word}, which isn't a slug field. ${slugs.length ? `Use $${slugs.join(" or $")}.` : `Add ${word}: field.slug({ from: "title" }).`}`,
    );
  if (made === "content" && !words.some((word) => word !== "language"))
    problems.push(
      `The path of ${name} is the same for every entry. Add a slug, as in "${path}/$slug".`,
    );
  return problems;
}

function checkCapacity(
  name: string,
  { capacity = [], fields }: CollectionDefinition,
  { collections }: SiteDefinition,
) {
  return capacity.flatMap(({ max }) => {
    if (Number.isFinite(max)) return [];
    return Object.entries(max).flatMap(([reference, number]) => {
      const field = fields[reference];
      if (field?.kind !== "reference")
        return [`The capacity of ${name} names "${reference}", which isn't a reference in it.`];
      const there = collections[field.to]?.fields ?? {};
      if (there[number]?.kind === "number") return [];
      const numbers = Object.keys(there).filter((key) => there[key]?.kind === "number");
      return [
        `The capacity of ${name} takes its number from ${field.to}.${number}, which isn't a number field. ${numbers.length ? `Use ${numbers.join(" or ")}.` : `Add ${number}: field.number() to ${field.to}.`}`,
      ];
    });
  });
}

function checkShowIf(name: string, { showIf = {} }: CollectionDefinition) {
  const follow = (field: string, seen: readonly string[]): readonly string[] | undefined => {
    if (seen.includes(field)) return [...seen.slice(seen.indexOf(field)), field];
    for (const next of Object.keys(showIf[field] ?? {})) {
      const circle = follow(next, [...seen, field]);
      if (circle) return circle;
    }
    return undefined;
  };
  for (const field of Object.keys(showIf)) {
    const circle = follow(field, []);
    if (circle)
      return [
        `In ${name}, showIf goes in a circle: ${circle.join(" needs ")}. Remove one of these conditions.`,
      ];
  }
  return [];
}

/** Two collections whose records would delete each other can't be emptied in one pass. */
function checkDeleting({ collections }: SiteDefinition) {
  const deletes = (name: string) =>
    Object.entries(collections).flatMap(([from, { fields }]) =>
      Object.values(fields).some(
        (field) =>
          field.kind === "reference" && field.to === name && field.whenDeleted === "delete",
      ) && from !== name
        ? [from]
        : [],
    );
  const follow = (name: string, seen: readonly string[]): readonly string[] | undefined => {
    if (seen.includes(name)) return seen.slice(seen.indexOf(name));
    for (const next of deletes(name)) {
      const circle = follow(next, [...seen, name]);
      if (circle) return circle;
    }
    return undefined;
  };
  for (const name of Object.keys(collections)) {
    const circle = follow(name, []);
    if (circle)
      return [
        `${circle.join(" and ")} delete each other. Use whenDeleted: "refuse" or "clear" in one of them.`,
      ];
  }
  return [];
}
