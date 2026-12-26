import { storedName, type FieldDefinition, type SiteDefinition } from "@repo/definition";
import { needsValue } from "@repo/fields";
import { Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

type OnlyInData =
  | "slug"
  | "richText"
  | "transcript"
  | "privateLink"
  | "list"
  | "blocks"
  | "account"
  | "amount"
  | "price"
  | "group"
  | "address"
  | "json";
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
  "account",
  "amount",
  "price",
  "group",
  "address",
  "json",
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

/** Whether the person fills it in. `visitor` and `changeNeeds` can leave it to staff and the site's code. */
export const isAsked = ({ visitor = "edit", changeNeeds }: AccountField) =>
  visitor === "edit" && changeNeeds === undefined;
/** Whether the person sees it on their account page without filling it in. */
export const isShown = ({ visitor }: AccountField) => visitor === "read";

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
    const names = [name, storedName(name, field)];
    if (["id", "email", "name"].some((one) => names.includes(one)))
      return yield* refused(`Every account has ${place} already.`, `Remove ${name} from fields.`);
    if (!isForAccounts(field))
      return yield* refused(
        `${place} is a ${field.kind}, which an account can't have.`,
        "Keep it in a collection with owned: true.",
      );
    if (field.kind === "reference" && isAsked(field))
      return yield* refused(
        `${place} points at ${field.to}, and the account page has no list of these to choose from.`,
        `Add visitor: "read" to ${name}. Staff choose it in Studio, or your code sets it.`,
      );
    if (field.changeNeeds && needsValue(field))
      return yield* refused(
        `${place} is required and only some staff can fill it in, so the others could add nobody.`,
        `Give ${name} a default, or make it optional.`,
      );
    if (site.accounts.join === "anyone" && !isAsked(field) && needsValue(field))
      return yield* refused(
        `${place} is required and nobody is asked for it, so an account that a visitor makes would have none.`,
        `Give ${name} a default, or make it optional.`,
      );
  }
});
