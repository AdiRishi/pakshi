import { Email } from "@repo/email";
import { Call, Database, readerFor } from "@repo/module/runtime";
import type { Visit } from "@repo/pages";
import * as Effect from "effect/Effect";

import { newAddressEmail, replacedAddressEmail } from "../emails.ts";
import { savePerson } from "../people/change.ts";
import { findPersonByEmail, type SignedInRow } from "../people/rows.ts";
import { Auth } from "./auth.ts";
import { issueCode } from "./issue-code.ts";
import { guessing } from "./limits.ts";
import { type CodeFor, codeOf } from "./stored-code.ts";

/** Only this account can use it, and it signs nobody in. */
const codeFor = ({ id }: SignedInRow, address: string): CodeFor => ({
  type: "change-email",
  email: `${id} ${address}`,
});

/** Sends a code to the address that somebody wants for their account. */
export const emailNewAddress = Effect.fnUntraced(function* (
  visit: Visit,
  account: SignedInRow,
  to: string,
) {
  const { name: site } = (yield* Call).release.definition;
  const { code, expiresAt } = yield* issueCode(visit, codeFor(account, to));
  yield* (yield* Email).tell(
    newAddressEmail,
    { site, code },
    { to, reader: visit.language, secret: { until: expiresAt } },
  );
});

/**
 * Gives an account another address, once somebody has typed the code that went there. From then on,
 * whoever reads the old mailbox can't get in: their sessions end, and so does the way through Google.
 */
export const changeAddress = Effect.fnUntraced(function* (
  visit: Visit,
  account: SignedInRow,
  address: string,
  code: string,
) {
  const { release, visitor } = yield* Call;
  const guess = guessing(`change ${account.id}`, visitor?.address ?? null);
  const minutes = yield* guess.take;
  if (minutes !== null) return { is: "too_many", minutes } as const;
  const what = codeFor(account, address);
  const { answer } = yield* (yield* Auth).ask(visit, (api) =>
    api.getVerificationOTP({ query: what }),
  );
  if (answer.otp === null || answer.otp !== code) return { is: "wrong" } as const;
  yield* guess.wasRight;

  const { sql, batch, transaction } = yield* Database;
  return yield* transaction(
    Effect.gen(function* () {
      const used = yield* sql`DELETE FROM accounts_codes WHERE ${codeOf(sql, what)} RETURNING id`;
      if (!used.length) return { is: "wrong" } as const;
      const owner = yield* findPersonByEmail(address);
      if (owner && owner.id !== account.id) return { is: "taken" } as const;
      yield* savePerson(account.id, () => Effect.succeed({ email: address }));
      yield* batch([
        sql`DELETE FROM accounts_logins WHERE account_id = ${account.id}`,
        sql`DELETE FROM accounts_sessions
          WHERE account_id = ${account.id} AND token <> ${account.token}`,
        sql`DELETE FROM accounts_codes
          WHERE ${codeOf(sql, { type: "sign-in", email: account.email })}`,
      ]);
      const reader =
        account.language === null ? visit.language : yield* readerFor(account.language);
      yield* (yield* Email).tell(
        replacedAddressEmail,
        { site: release.definition.name },
        { to: account.email, reader, secret: false },
      );
      return { is: "right" } as const;
    }),
  );
});
