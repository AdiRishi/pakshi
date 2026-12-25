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

/** For `LIKE` in SQL. */
export const testAccounts = `${test}%`;

/** The one of the pretend bank, where nobody has any money. */
export const pretendAccount = "pretend";

/** Whether no real money moved there. */
export const isTestAccount = (account: string) => account.startsWith(test);
