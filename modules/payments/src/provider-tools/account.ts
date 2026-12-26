import { createHash } from "node:crypto";

import * as Redacted from "effect/Redacted";

const test = "test:";

/**
 * The account that a payment is written down with. Test keys belong to the same merchant ID as live
 * ones and make other payments, so they count as an account of their own.
 */
export const accountNamed = (id: string, isTest: boolean) => (isTest ? `${test}${id}` : id);

/** The same for keys that say themselves whether they are for tests. */
export const accountOf = (id: Redacted.Redacted, key: Redacted.Redacted) =>
  accountNamed(Redacted.value(id).trim(), /^(?:sk|rk|rzp)_test_/u.test(Redacted.value(key).trim()));

const hashed = "hash:";
/**
 * The account behind a value that only its author knows. It can be the key itself, so the books get a
 * hash, which is enough to tell two accounts apart.
 */
export const hashedAccount = (value: string) =>
  hashed + createHash("sha256").update(value.trim()).digest("hex").slice(0, 16);

/** What the owner knows an account by. `null` for a hash, which says nothing to anybody. */
export const readableAccount = (account: string) => (account.includes(hashed) ? null : account);

/** For `LIKE` in SQL. */
export const testAccounts = `${test}%`;

/** The one of the pretend bank, where nobody has any money. */
export const pretendAccount = "pretend";

/** Whether no real money moved there. */
export const isTestAccount = (account: string) => account.startsWith(test);
