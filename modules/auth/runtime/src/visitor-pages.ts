import { action, fields, group, InvalidInput, page, type Database } from "@pakshi/runtime";
import { and, desc, eq, lt, sql } from "drizzle-orm";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";

import type { Accounts } from "./accounts.js";
import { history, users } from "./tables.js";

/** What staff can see and do in Studio about visitors who have an account. */
export function visitorPages({ db, run }: Database["Service"], accounts: Accounts) {
  const visitors = page("visitors", {
    label: { en: "Accounts", fr: "Comptes" },
    permission: "visitors",
    fields: {
      email: fields.text({ label: { en: "Email", fr: "E-mail" } }),
      twoStep: fields.boolean({
        label: { en: "Two-step sign-in", fr: "Connexion en deux étapes" },
      }),
    },
    filters: ["email"],
    empty: {
      en: "No visitor has an account yet",
      fr: "Aucun visiteur n'a encore de compte",
    },
    /** Newest first. The cursor holds what the last row is sorted by, so it works after a deletion. */
    list: Effect.fnUntraced(function* ({ where: { email } = {}, cursor, limit }) {
      const [createdAt, id] = cursor?.split("/") ?? [];
      if (cursor !== undefined && !id)
        return yield* new InvalidInput({ message: "This cursor belongs to another list." });
      const contains = email instanceof Object && "contains" in email ? email.contains : undefined;
      let found;
      if (contains) found = sql`instr(${users.email}, ${contains.trim().toLowerCase()}) > 0`;
      else if (Predicate.isString(email)) found = eq(users.email, email.trim().toLowerCase());
      // Every account has an address, so none is empty.
      else if (email !== undefined) found = sql`0`;
      const rows = yield* run(
        db
          .select()
          .from(users)
          .where(
            and(
              found,
              id ? sql`(${users.createdAt}, ${users.id}) < (${createdAt}, ${id})` : undefined,
            ),
          )
          .orderBy(desc(users.createdAt), desc(users.id))
          .limit(limit + 1),
      );
      const items = rows.slice(0, limit);
      const last = items.at(-1);
      return {
        items: items.map(({ twoFactorEnabled, ...user }) => ({
          ...user,
          twoStep: twoFactorEnabled === true,
        })),
        nextCursor: last && rows.length > limit ? `${last.createdAt}/${last.id}` : null,
      };
    }),
    delete: {
      permission: "delete",
      confirm: {
        en: "Make sure that you know who is asking. The visitor is signed out everywhere and loses access to what they bought. Nothing is refunded. Orders stay.",
        fr: "Assurez-vous de l'identité du demandeur. Le visiteur est déconnecté partout et perd l'accès à ses achats. Rien n'est remboursé. Les commandes restent.",
      },
      run: ({ id }) =>
        Effect.map(accounts.removeChosen({ id }), ({ deleted }) => ({
          status: deleted ? ("deleted" as const) : ("missing" as const),
        })),
    },
    actions: {
      turnOffTwoStep: action({
        label: { en: "Turn off two-step sign-in", fr: "Désactiver la connexion en deux étapes" },
        permission: "manage",
        when: { twoStep: true },
        confirm: {
          en: "Make sure that you know who is asking. The visitor is signed out everywhere. After that, a code sent to their email is enough to sign in.",
          fr: "Assurez-vous de l'identité du demandeur. Le visiteur est déconnecté partout. Ensuite, un code envoyé par e-mail suffit pour se connecter.",
        },
        run: Effect.fnUntraced(function* ({ id }) {
          const { visitors: changed } = yield* accounts.turnOffTwoStep({ id });
          // After a lost reply it is already off.
          return { status: changed || (yield* accounts.exists(id)) ? "done" : "missing" } as const;
        }),
      }),
    },
  });

  const changes = page("changes", {
    label: { en: "Account changes", fr: "Changements" },
    permission: "visitors",
    fields: {
      visitor: fields.text({ label: { en: "Account ID", fr: "ID du compte" } }),
      at: fields.datetime({ label: { en: "When", fr: "Quand" } }),
      deleted: fields.boolean({ label: { en: "Deleted", fr: "Supprimé" } }),
      twoStepOff: fields.boolean({
        label: { en: "Two-step sign-in turned off", fr: "Deux étapes désactivées" },
      }),
      staff: fields.text({ label: { en: "By staff", fr: "Par l'équipe" } }),
    },
    empty: {
      en: "No account was deleted, and nobody turned off two-step sign-in",
      fr: "Aucun compte supprimé ni connexion en deux étapes désactivée",
    },
    /** Newest first. The cursor is the last entry's ID, so new entries don't shift the list. */
    list: Effect.fnUntraced(function* ({ cursor, limit }) {
      const before = cursor === undefined ? undefined : Number(cursor);
      if (before !== undefined && !Number.isSafeInteger(before))
        return yield* new InvalidInput({ message: "This cursor belongs to another list." });
      const rows = yield* run(
        db
          .select()
          .from(history)
          .where(before === undefined ? undefined : lt(history.id, before))
          .orderBy(desc(history.id))
          .limit(limit + 1),
      );
      const items = rows.slice(0, limit);
      return {
        items: items.map(({ id, at, action: change, visitor, staffId, staffEmail }) => ({
          id: String(id),
          at,
          deleted: change === "deleted",
          twoStepOff: change === "two-step-off",
          visitor,
          staff: staffEmail ?? staffId,
        })),
        nextCursor: rows.length > limit ? (items.at(-1)?.id.toString() ?? null) : null,
      };
    }),
  });

  return group("visitors", { label: { en: "Visitors", fr: "Visiteurs" }, icon: "people" }, [
    visitors,
    changes,
  ]);
}
