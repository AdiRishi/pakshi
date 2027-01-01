import { isEmailAddress } from "@repo/definition/values";
import type { Json } from "@repo/definition/wire";
import { Email } from "@repo/email";
import {
  checkLocked,
  withHiddenValues,
  fallbackOf,
  isNothing,
  keyOf,
  readGiven,
  refuseProblems,
  refuseUnseenAmounts,
  storedOr,
  type Stored,
  type Values,
} from "@repo/fields";
import { Call, Database, Refusal, staffRefusal, tell } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { accounts } from "../contract/index.ts";
import {
  aboutFields,
  accountFields,
  allOf,
  splitAbout,
  type AccountFields,
} from "../fields/kinds.ts";
import { checkRequired } from "../fields/required.ts";
import { forStaff } from "../texts/staff/index.ts";
import {
  addressTaken,
  asAccount,
  checkFindable,
  encodeFields,
  problemWithEmail,
  refuseBlocked,
  tellCreated,
  useFiles,
} from "./create.ts";
import { canSignIn, needsInvitation } from "./may-sign-in.ts";
import { checkJoins, checkOpens, tellReferencesChanged } from "./opens.ts";
import { accountLinks, needsSelection } from "./references.ts";
import {
  changedTo,
  foldedPerson,
  checkVersion,
  findPerson,
  findPersonByEmail,
  hasSignedIn,
  noAccount,
  ownerOf,
  type PersonRow,
} from "./rows.ts";

type Change = Partial<
  Pick<
    PersonRow,
    | "email"
    | "name"
    | "phone"
    | "language"
    | "fields"
    | "may_sign_in"
    | "is_exception"
    | "blocked_at"
  >
>;

/**
 * Saves what `change` makes of a person as they are now. Nobody else changes them in between. If they
 * can sign in for the first time afterwards, the site hears of a new account.
 */
export const savePerson = Effect.fnUntraced(function* <E, R>(
  id: string,
  change: (before: PersonRow) => Effect.Effect<Change, E, R>,
  account?: Changing["account"],
) {
  const { sql, batch, transaction } = yield* Database;
  return yield* transaction(
    Effect.gen(function* () {
      const before = yield* findPerson(id);
      if (!before) return yield* noAccount(id);
      const next = yield* changedTo(before, {
        ...before,
        ...(yield* change(before)),
        // A saved profile must survive cleanup even if its first sign-in never finishes.
        unfinished_since: null,
      });
      const { email, name, phone, language, fields, may_sign_in, blocked_at } = next;
      const isNew = may_sign_in && !before.may_sign_in;
      if (next.user_id === null) yield* checkFindable(next);
      const isTheirsNow = email !== null && email !== before.email;
      // The block holds for the mailboxes that they had when it began.
      if (isTheirsNow && before.blocked_at !== null) return yield* refuseBlocked;
      if (isNew || isTheirsNow) yield* checkOpens(before);
      if (account) yield* checkRequired(next, account === "invite");
      if (isTheirsNow && before.email !== null)
        yield* tell(accounts, "readdressed", {
          ...ownerOf(before),
          before: before.email,
          now: email,
        });
      yield* batch([
        ...(before.email !== null && email !== before.email
          ? [
              ...(yield* Email).keepRecipient(id, { address: before.email }),
              sql`INSERT INTO accounts_former_addresses VALUES (${id}, ${before.email})
                ON CONFLICT DO NOTHING`,
            ]
          : []),
        sql`UPDATE accounts SET email = ${email}, name = ${name}, phone = ${phone},
          language = ${language}, fields = ${yield* encodeFields(fields)}, folded = ${foldedPerson(next)},
          may_sign_in = ${Number(may_sign_in)}, blocked_at = ${blocked_at}, unfinished_since = ${next.unfinished_since},
          is_exception = ${Number(next.is_exception || (isTheirsNow && (yield* needsInvitation(email))))},
          updated_at = ${next.updated_at}, version = ${next.version} WHERE id = ${id}`,
        ...(yield* useFiles(id, fields)),
        ...(isNew ? yield* tellCreated(yield* asAccount(next)) : []),
      ]);
      yield* tellReferencesChanged(before.fields, next);
      return next;
    }),
  );
});

const readAddition = Schema.decodeUnknownOption(Schema.Struct({ add: Schema.Finite }));

/** Additions and protected references need the current row inside the transaction. */
function splitChanges(fields: AccountFields, changes: Values, call: Call["Service"]) {
  const references: Record<string, Json> = {};
  const added = new Map<string, number>();
  const given: Record<string, Json> = {};
  for (const [name, value] of Object.entries(changes)) {
    const addition = Option.getOrUndefined(readAddition(value));
    const field = fields[name];
    if (addition && field?.kind === "number") added.set(name, addition.add);
    else if (field?.kind === "reference" && needsSelection(call, field.to))
      references[name] = value;
    else given[name] = value;
  }
  return { added, given, references };
}

const readReferences = Effect.fnUntraced(function* (
  fields: AccountFields,
  given: Values,
  before: Stored,
) {
  if (!Object.keys(given).length) return;
  const canReference = yield* accountLinks(fields, [before]);
  const values = yield* withHiddenValues(fields, given, before, canReference);
  return yield* readGiven(fields, values, "edit");
});

/** The sums, without the errors that decimals bring. */
const addTo = (fields: AccountFields, before: Stored, added: ReadonlyMap<string, number>) =>
  Object.fromEntries(
    Object.entries(fields).flatMap(([name, field]): [string, Json][] => {
      const add = added.get(name);
      if (field.kind !== "number" || add === undefined) return [];
      const sum = Number(storedOr(name, field, before) ?? 0) + add;
      return [[name, Number(sum.toFixed(field.decimals ?? 0))]];
    }),
  );

/**
 * Corrects an address. Once somebody has signed in, the account is theirs, and another address takes a
 * code. That holds too for one that staff gave them and that they haven't used yet.
 */
const correctEmail = Effect.fnUntraced(function* (before: PersonRow, email: string | null) {
  if (email === before.email) return email;
  if (hasSignedIn(before))
    return yield* staffRefusal("invalid", forStaff.said("address.proven"), {
      fields: ["email"],
    });
  if (email === null) {
    if (before.may_sign_in)
      yield* refuseProblems("accounts", [problemWithEmail({ is: "required" })]);
    return null;
  }
  if (!isEmailAddress(email))
    yield* refuseProblems("accounts", [problemWithEmail({ is: "badly written", format: "email" })]);
  if (yield* findPersonByEmail(email)) return yield* addressTaken;
  return email;
});

type About = ReturnType<typeof splitAbout>["about"];
/** What nobody has written down yet. */
const missingIn = (before: PersonRow, { name, phone, language }: About): About => ({
  ...(!before.name && name !== undefined && { name }),
  ...(before.phone === null && phone !== undefined && { phone }),
  ...(before.language === null && language !== undefined && { language }),
});
/** The same for the site's own fields. Nobody has chosen a default. */
export const missingOf = (fields: AccountFields, before: Stored, given: Stored): Stored => {
  const chosen = new Set(
    Object.entries(fields).flatMap(([name, field]) => {
      const value = storedOr(name, field, before);
      return isNothing(value) || value === fallbackOf(field) ? [] : [keyOf(name, field)];
    }),
  );
  return Object.fromEntries(Object.entries(given).filter(([key]) => !chosen.has(key)));
};

interface Changing {
  /** With one, it is refused if the person isn't as they were then. */
  readonly version?: string | undefined;
  /** Another address, or `null` for none. */
  readonly email?: string | null | undefined;
  readonly account?: "invite" | "add" | "update";
  /** Keeps what is there already, unless it is only the default. */
  readonly onlyMissing?: boolean;
}

/** What the site's code and staff do. It can also set what the person can't, such as a role. */
export const updatePerson = Effect.fnUntraced(function* (
  id: string,
  changes: Values,
  { version, email, account, onlyMissing = false }: Changing = {},
) {
  const call = yield* Call;
  const { definition } = call.release;
  const own = accountFields(definition);
  const fields = { ...aboutFields(definition), ...own };
  const { added, given, references } = splitChanges(own, changes, call);
  yield* refuseUnseenAmounts(own, given);
  // Before the transaction, because this saves the files.
  const { stored, problems, recheck } = yield* readGiven(fields, given, "edit");
  return yield* savePerson(
    id,
    Effect.fnUntraced(function* (before) {
      yield* checkVersion(before, version);
      if (account === "update" && (!before.may_sign_in || !(yield* canSignIn(before))))
        return yield* new Refusal({
          code: "not_found",
          message: `${id} is somebody without an account.`,
          fix: "Add them with site.system.accounts.add and their email address first, or let staff change them.",
          says: forStaff.said("person.noAccount"),
        });
      if (
        before.user_id !== null &&
        (email !== undefined || "name" in changes || "phone" in changes)
      )
        return yield* staffRefusal("invalid", forStaff.said("person.inApp"));
      const letIn = account === "invite" || account === "add";
      if (letIn) {
        yield* asAccount(before);
        if (before.blocked_at !== null) return yield* refuseBlocked;
      }
      const hasAccount = before.may_sign_in || letIn;
      const links = yield* readReferences(own, references, before.fields);
      const faults = [
        ...(recheck?.(allOf(before)) ?? problems),
        ...(links?.recheck?.(before.fields) ?? links?.problems ?? []),
      ];
      yield* refuseProblems(
        "accounts",
        faults.filter(({ reason }) => hasAccount || reason.is !== "required"),
      );
      const sums = yield* readGiven(own, addTo(own, before.fields, added));
      yield* refuseProblems("accounts", sums.problems);
      const changed = splitAbout({ ...stored, ...links?.stored });
      const next = {
        about: onlyMissing ? missingIn(before, changed.about) : changed.about,
        fields: {
          ...before.fields,
          ...(onlyMissing ? missingOf(own, before.fields, changed.fields) : changed.fields),
          ...sums.stored,
        },
      };
      yield* checkLocked(own, before.fields, next.fields);
      yield* checkJoins(before.fields, next.fields);
      return {
        ...next.about,
        fields: next.fields,
        may_sign_in: hasAccount,
        is_exception: before.is_exception || (letIn && (yield* needsInvitation(before.email))),
        ...(email !== undefined && { email: yield* correctEmail(before, email) }),
      };
    }),
    account,
  );
});
