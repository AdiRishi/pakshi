import * as Context from "effect/Context";
import * as Schema from "effect/Schema";

import { at, call } from "./client.ts";

export const AccountId = Schema.String.check(
  Schema.isPattern(/^[0-9a-f]{32}$/u, { message: "Expected a Cloudflare account ID" }),
);

/** The account that everything goes into. */
export class Account extends Context.Service<Account, { readonly id: string }>()(
  "@repo/deploy/Account",
) {}

/** The accounts that the sign-in can reach. */
export const listAccounts = call({
  doing: "list your accounts",
  permission: "Account Settings: Read",
  method: "GET",
  path: at`/accounts`,
  query: { per_page: "50" },
  answer: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
});
