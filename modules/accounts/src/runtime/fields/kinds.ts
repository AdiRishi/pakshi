import type { FieldDefinition, SiteDefinition } from "@repo/definition";
import { Refusal } from "@repo/runtime";
import * as Effect from "effect/Effect";

type OnlyInData = "slug" | "richText" | "transcript" | "privateLink" | "list" | "blocks";
/** A field that an account can have. */
export type AccountField = Exclude<FieldDefinition, { readonly kind: OnlyInData }>;
export type AccountFields = { readonly [name: string]: AccountField };

const onlyInData = new Set<FieldDefinition["kind"]>([
  "slug",
  "richText",
  "transcript",
  "privateLink",
  "list",
  "blocks",
]);
const isForAccounts = (field: FieldDefinition): field is AccountField =>
  !onlyInData.has(field.kind);

/** The site's own fields. `checkFields` has refused a definition with any others. */
export const accountFields = ({ accounts }: SiteDefinition): AccountFields =>
  Object.fromEntries(
    Object.entries(accounts?.fields ?? {}).flatMap(([name, field]) =>
      isForAccounts(field) ? [[name, field]] : [],
    ),
  );

export const isOptional = ({ optional }: AccountField) => optional === true;

/** What an account has that was saved without this field. */
export function fallbackOf(field: AccountField) {
  switch (field.kind) {
    case "boolean":
      return field.default ?? false;
    case "text":
    case "number":
      return field.default ?? null;
    case "money":
      return field.default?.$money[0] ?? null;
    case "select":
      return field.default ?? (field.many ? [] : null);
    case "reference":
      return field.many ? [] : null;
    default:
      return null;
  }
}

/** Whether an account can't be without a value that somebody has to give. */
export const needsValue = (field: AccountField) => !isOptional(field) && fallbackOf(field) === null;

/** Whether visitors fill it in themselves. */
export const isAsked = ({ readOnly }: AccountField) => readOnly !== true;

const refused = (message: string, fix: string) => new Refusal({ code: "invalid", message, fix });

/** Refuses a definition with which nobody could sign in. */
export const checkFields = Effect.fnUntraced(function* (site: SiteDefinition) {
  if (!site.accounts) return;
  if (!site.email)
    return yield* refused(
      "The site has accounts and can't send the codes for signing in.",
      'Add email: { from: "hello@your-domain.example" } to defineSite.',
    );
  for (const [name, field] of Object.entries(site.accounts.fields)) {
    const place = `accounts.${name}`;
    if (["id", "email", "name"].includes(name))
      return yield* refused(`Every account has ${place} already.`, `Remove ${name} from fields.`);
    if (!isForAccounts(field))
      return yield* refused(
        `${place} is a ${field.kind}, which an account can't have.`,
        "Keep it in a collection with owned: true.",
      );
    if (field.kind === "reference" && isAsked(field))
      return yield* refused(
        `${place} points at ${field.to}, and the account page has no list of these to choose from.`,
        `Add readOnly: true to ${name}, and set it in your code.`,
      );
    if (site.accounts.join === "anyone" && !isAsked(field) && needsValue(field))
      return yield* refused(
        `${place} is required and nobody is asked for it, so an account that a visitor makes would have none.`,
        `Give ${name} a default, or make it optional.`,
      );
  }
});
