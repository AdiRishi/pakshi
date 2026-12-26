import type { Database } from "@repo/module/runtime";

/** What a code is for, in the words of Better Auth. */
export interface CodeFor {
  readonly type: "sign-in" | "change-email";
  /** Whose it is: an address. For a change, the account and its new address. */
  readonly email: string;
}

/** Finds a code in `accounts_codes`, by the name that Better Auth gives it. */
export const codeOf = (sql: Database["Service"]["sql"], { type, email }: CodeFor) =>
  sql`identifier = ${`${type}-otp-${email.toLowerCase()}`}`;
