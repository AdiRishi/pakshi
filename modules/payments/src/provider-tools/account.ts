import * as Redacted from "effect/Redacted";

const test = "test:";

/**
 * The account that a payment is written down with. Test keys belong to the same merchant ID as live
 * ones and make other payments, so they count as an account of their own.
 */
export const accountOf = (id: Redacted.Redacted, key: Redacted.Redacted) => {
  const own = Redacted.value(id).trim();
  return /^(?:sk|rk|rzp)_test_/u.test(Redacted.value(key).trim()) ? `${test}${own}` : own;
};

/** For `LIKE` in SQL. */
export const testAccounts = `${test}%`;

/** The one of the pretend bank, where nobody has any money. */
export const pretendAccount = "pretend";

/** Whether no real money moved there. */
export const isTestAccount = (account: string) => account.startsWith(test);
