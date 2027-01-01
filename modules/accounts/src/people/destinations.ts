import { inboxOf, isEmailAddress } from "@repo/definition/values";
import type { Json } from "@repo/definition/wire";
import type { EmailDestination, EmailSource } from "@repo/email";
import { Call, Database, isOneOf, Refusal, rowsOf, transaction } from "@repo/module/runtime";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { blockedInboxes, isAccount } from "./may-sign-in.ts";
import { addressIdentifiesPerson, cleanEmail } from "./rows.ts";

type Selection =
  | { readonly kind: "custom"; readonly recipients: unknown }
  | {
      readonly kind: "collection";
      readonly to: "email" | "accountId";
      readonly rows: readonly { readonly value: Json | undefined; readonly source: EmailSource }[];
    };

interface Candidate {
  readonly to: "email" | "accountId";
  readonly value: Json | undefined;
  readonly source: EmailSource | null;
}

const readRecipients = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Union([
      Schema.Struct({ email: Schema.String }),
      Schema.Struct({ accountId: Schema.String }),
    ]),
  ).check(Schema.isMaxLength(10_000)),
  { onExcessProperty: "error" },
);

const Address = Schema.Struct({
  id: Schema.String,
  email: Schema.NullOr(Schema.String),
  eligible: Schema.BooleanFromBit,
});
const readAddresses = rowsOf(Address);
const batchSize = 500;

const accountAddresses = Effect.fnUntraced(function* (candidates: readonly Candidate[]) {
  const ids = new Set(
    candidates.flatMap(({ to, value }) =>
      to === "accountId" && typeof value === "string" ? [value] : [],
    ),
  );
  const found = new Map<string, typeof Address.Type>();
  if (!ids.size) return found;
  const { sql } = yield* Database;
  const active = (yield* Call).release.definition.accounts ? yield* isAccount : sql`0`;
  for (const batch of Arr.chunksOf(ids, batchSize)) {
    const rows = yield* readAddresses(sql`SELECT id, email,
      (${active}) AND email_proven = 1 AND unfinished_since IS NULL AND blocked_at IS NULL
        AND ${addressIdentifiesPerson(sql)} AS eligible
      FROM accounts WHERE ${isOneOf(sql, "id", batch)}`);
    for (const row of rows) found.set(row.id, row);
  }
  return found;
});

const resolve = Effect.fnUntraced(
  function* (candidates: readonly Candidate[]) {
    const accounts = yield* accountAddresses(candidates);
    const counts = { missing: 0, invalid: 0, excluded: 0, duplicate: 0 };
    const addresses: EmailDestination[] = [];
    const excluded = new Set<string>();
    for (const { to, value, source } of candidates) {
      if (value === undefined || value === null || (typeof value === "string" && !value.trim())) {
        counts.missing++;
        continue;
      }
      if (typeof value !== "string") {
        counts.invalid++;
        continue;
      }
      const account = to === "accountId" ? accounts.get(value) : undefined;
      const address = to === "email" ? value : account?.email;
      if (!address) {
        counts.missing++;
        continue;
      }
      if (!isEmailAddress(address.trim())) {
        counts.invalid++;
        continue;
      }
      const email = cleanEmail(address);
      if (account && !account.eligible) excluded.add(email);
      addresses.push({ email, accountId: account?.id ?? null, source });
    }

    const blocked = new Set<string>();
    const inboxes = new Set(addresses.map(({ email }) => inboxOf(email)));
    for (const batch of Arr.chunksOf(inboxes, batchSize))
      for (const row of yield* blockedInboxes(batch)) blocked.add(row.inbox);

    const unique = new Map<string, EmailDestination>();
    for (const destination of addresses) {
      const { email, accountId } = destination;
      if (excluded.has(email) || blocked.has(inboxOf(email))) {
        counts.excluded++;
        continue;
      }
      const previous = unique.get(email);
      if (previous) counts.duplicate++;
      // An account must still own the address at delivery, even if a guest supplied it first.
      if (
        !previous ||
        (previous.accountId === null && accountId !== null) ||
        (previous.source && destination.source && destination.source.id < previous.source.id)
      )
        unique.set(email, destination);
    }
    return { destinations: [...unique.values()], counts: { eligible: unique.size, ...counts } };
  },
  transaction,
  Effect.orDie,
);

/** Resolve a complete selection for a one-off notice. Only counts may leave the Runtime. */
export const resolveDestinations = Effect.fnUntraced(function* (selection: Selection) {
  if (selection.kind === "collection")
    return yield* resolve(
      selection.rows.map(({ value, source }) => ({ to: selection.to, value, source })),
    );
  const recipients = yield* readRecipients(selection.recipients).pipe(
    Effect.mapError(
      () =>
        new Refusal({
          code: "invalid",
          message:
            "An audience must return up to 10,000 recipients, each with only an email or an accountId.",
        }),
    ),
  );
  return yield* resolve(
    recipients.map((recipient) =>
      "email" in recipient
        ? { to: "email", value: recipient.email, source: null }
        : { to: "accountId", value: recipient.accountId, source: null },
    ),
  );
});

/** Recheck the approved destination without following an account to a new address. */
export const stillAllowed = Effect.fnUntraced(function* ({
  email,
  accountId,
}: Pick<EmailDestination, "email" | "accountId">) {
  const { destinations } = yield* resolve([
    accountId === null
      ? { to: "email", value: email, source: null }
      : { to: "accountId", value: accountId, source: null },
  ]);
  return destinations[0]?.email === email;
});
