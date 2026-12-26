import type { Database } from "@repo/module/runtime";

/** Finds the code for an address in `accounts_codes`, by the name that Better Auth gives it. */
export const codeOf = (sql: Database["Service"]["sql"], email: string) =>
  sql`identifier = ${`sign-in-otp-${email}`}`;
