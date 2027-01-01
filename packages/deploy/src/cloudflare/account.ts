import {
  getAccount,
  listAccounts as listCloudflareAccounts,
} from "@distilled.cloud/cloudflare/accounts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { call } from "./client.ts";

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
  operation: Effect.map(listCloudflareAccounts({ perPage: 50 }), (page) => page.result),
  answer: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
});

export const readAccountName = Effect.gen(function* () {
  const { id } = yield* Account;
  const { name } = yield* call({
    doing: "read the account's name",
    permission: "Account Settings: Read",
    operation: getAccount({ accountId: id }),
    answer: Schema.Struct({ name: Schema.NonEmptyString }),
  });
  return name;
});
