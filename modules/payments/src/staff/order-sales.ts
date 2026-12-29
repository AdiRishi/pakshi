import { testAccounts } from "../provider-tools/account.ts";

/** Only the attempt that actually paid can make the order a test purchase. */
export const testOrderReceipts = `SELECT p.goods FROM payments p
  JOIN payments_attempts a ON a.id = p.paid_by
  WHERE p.state = 'paid' AND p.mistaken = 0 AND p.goods IS NOT NULL AND a.account LIKE '${testAccounts}'`;
