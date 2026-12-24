import { Flag } from "effect/cli";

/** Names a standalone site. */
export const target = {
  accountId: Flag.String("account-id").pipe(Flag.withDescription("Cloudflare account ID")),
  name: Flag.String("name").pipe(Flag.withDescription("Standalone Site Worker name")),
};
