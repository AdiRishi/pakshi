import { chooseLanguage } from "@repo/definition/texts";
import { Email } from "@repo/email";
import { Call, Database, lineFor } from "@repo/module/runtime";
import type { Visit } from "@repo/pages";
import * as Effect from "effect/Effect";

import { newAddressEmail } from "../emails.ts";
import { readdress } from "../people/readdress.ts";
import type { SignedInRow } from "../people/rows.ts";
import { thingOf } from "../people/thing.ts";
import { Auth } from "./auth.ts";
import { issueCode } from "./issue-code.ts";
import { guessing } from "./limits.ts";
import { closeCodes } from "./open-codes.ts";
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
    { to, reader: visit.language, secret: { until: expiresAt, isAwaited: true } },
  );
});

/** Gives an account another address, once somebody has typed the code that went there. */
export const changeAddress = Effect.fnUntraced(function* (
  visit: Visit,
  account: SignedInRow,
  address: string,
  code: string,
) {
  const { visitor, release } = yield* Call;
  const from = { address: visitor?.address ?? null, browser: null };
  const guess = guessing(`change ${account.id}`, from);
  const minutes = (yield* guess.takeFromHere) ?? (yield* guess.takeFromAll);
  if (minutes !== null) return { is: "too_many", minutes } as const;
  const what = codeFor(account, address);
  const { ask } = yield* Auth;
  const { answer } = yield* ask(visit, (api) => api.getVerificationOTP({ query: what }));
  if (answer.otp === null || answer.otp !== code) return { is: "wrong" } as const;
  yield* guess.wasRight({ countedForAll: true });
  yield* closeCodes(address);

  const { sql, transaction } = yield* Database;
  const changed = yield* transaction(
    Effect.gen(function* () {
      // In another window, they can have changed it a moment ago, which has ended this session.
      const here = yield* sql`SELECT 1 FROM accounts_sessions WHERE token = ${account.token}`;
      if (!here.length) return { is: "over" } as const;
      const used = yield* sql`DELETE FROM accounts_codes WHERE ${codeOf(sql, what)} RETURNING id`;
      if (!used.length) return { is: "wrong" } as const;
      const reader =
        account.language === null
          ? visit.language
          : chooseLanguage(account.language, release.definition);
      const done = yield* readdress(account.id, { address, by: "themselves", reader });
      if (done.is === "taken") return done;
      const { statement } = yield* lineFor({
        operation: "accounts.new_address",
        did: "accounts.staff.did.accounts.new_address",
        before: yield* thingOf(done.before),
        thing: yield* thingOf(done.after),
      });
      yield* statement;
      return { is: "right" } as const;
    }),
  );
  if (changed.is !== "right") return changed;
  // A copy of the old cookie would still be signed in, if this browser kept its session.
  const opened = yield* ask(visit, (api) =>
    api.openSession({ body: { userId: account.id }, returnHeaders: true }),
  );
  return { is: "right", cookies: opened.answer.headers.getSetCookie() } as const;
});
