import {
  storedName,
  type FieldDefinition,
  type Fields,
  type SiteDefinition,
} from "@repo/definition";
import { keyOf, needsValue, textOf, type Stored } from "@repo/fields";
import { Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

type OnlyInData =
  | "slug"
  | "richText"
  | "transcript"
  | "privateLink"
  | "link"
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
  "link",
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

export const longestName = 200;

/** What every person has beside their address. Each is a column of its own, and empty is `null`. */
export function aboutFields({
  languages,
  accounts,
}: Pick<SiteDefinition, "languages" | "accounts">) {
  const isOptional = (name: "name" | "phone") => !accounts?.required?.includes(name);
  return {
    name: { kind: "text", optional: isOptional("name"), maxLength: longestName },
    phone: { kind: "text", optional: isOptional("phone"), format: "phone" },
    /** In which of the site's languages they get their emails. */
    language: { kind: "select", optional: true, options: languages },
  } satisfies Fields;
}
/** All that the site can want to know of a person. */
export const personFields = (site: SiteDefinition) => ({
  ...aboutFields(site),
  ...accountFields(site),
});

const keyOfText = (name: string) => keyOf(name, { kind: "text" });
const keys = {
  name: keyOfText("name"),
  phone: keyOfText("phone"),
  language: keyOfText("language"),
};
const given = (value: Stored[string]) => textOf(value).trim() || null;

/** All that is stored of a person, by the keys of `personFields`. */
export const allOf = ({
  name,
  phone,
  language,
  fields,
}: Record<keyof typeof keys, string | null> & { readonly fields: Stored }): Stored => ({
  ...fields,
  // Better Auth writes an empty one for somebody new.
  [keys.name]: name || null,
  [keys.phone]: phone,
  [keys.language]: language,
});

/** Tells `aboutFields` from the site's own fields, in values that were read together. */
export function splitAbout(stored: Stored) {
  const { [keys.name]: name, [keys.phone]: phone, [keys.language]: language, ...fields } = stored;
  const about = {
    ...(name !== undefined && { name: given(name) }),
    ...(phone !== undefined && { phone: given(phone) }),
    ...(language !== undefined && { language: given(language) }),
  };
  return { about, fields };
}

/** Whether the person fills it in. `visitor` and `changeNeeds` can leave it to staff and the site's code. */
export const isAsked = ({ visitor = "edit", changeNeeds }: AccountField) =>
  visitor === "edit" && changeNeeds === undefined;
/** Whether the person sees it on their account page without filling it in. */
export const isShown = ({ visitor }: AccountField) => visitor === "read";

const refused = (message: string, fix: string) => new Refusal({ code: "invalid", message, fix });

/** Refuses a definition with which nobody could sign in. */
export const checkFields = Effect.fnUntraced(function* (site: SiteDefinition) {
  if (!site.accounts) return;
  const inApp = site.accounts.join === "app";
  if (inApp && !site.pages.signIn)
    return yield* refused(
      "The app signs visitors in.",
      "Set pages.signIn to the app's sign-in page.",
    );
  if (!inApp && !site.email)
    return yield* refused(
      "The site has accounts and can't send the codes for signing in.",
      'Add email: { from: "hello@your-domain.example" } to defineSite.',
    );
  for (const [name, field] of Object.entries(site.accounts.fields)) {
    const place = `accounts.${name}`;
    const names = [name, storedName(name, field)];
    if (
      ["id", ...(inApp ? ["userId"] : []), "email", ...Object.keys(aboutFields(site))].some((one) =>
        names.includes(one),
      )
    )
      return yield* refused(
        `Pakshi keeps the ${name} of every person already, so ${place} can't be a field of your own.`,
        ["name", "phone"].includes(name)
          ? `Remove ${name} from fields. If everybody has to give it, write required: ["${name}"] in accounts.`
          : `Remove ${name} from fields.`,
      );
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
    if ((inApp || (site.accounts.join !== "invited" && !isAsked(field))) && needsValue(field))
      return yield* refused(
        `${place} is required and nobody is asked for it, so an account that a visitor makes would have none.`,
        `Give ${name} a default, or make it optional.`,
      );
  }
});
