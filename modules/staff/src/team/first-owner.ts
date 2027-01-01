import { Email } from "@repo/email";
import {
  Call,
  Database,
  lineFor,
  onlyRefusals,
  Refusal,
  rowsOf,
  Studio,
  transaction,
} from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { ownerRole } from "../contract/role.ts";
import { ownerEmail } from "../emails.ts";
import { addInvitation, cleanAddress } from "./invitations.ts";
import { memberThing } from "./things.ts";

const stale = () =>
  new Refusal({
    code: "condition",
    message: "Site ownership has changed. Check the current owner before inviting anyone.",
  });

export const advanceOwnership = Effect.fn("advanceOwnership")(function* (ownership: number) {
  const { sql } = yield* Database;
  const [current] = yield* sql`UPDATE staff_setup SET ownership = ${ownership}
    WHERE ownership <= ${ownership} RETURNING singleton`;
  if (!current) return yield* stale();
  yield* sql`DELETE FROM staff_succession WHERE ownership < ${ownership}`;
  yield* sql`DELETE FROM staff_departed_owners WHERE ownership < ${ownership}`;
  yield* sql`DELETE FROM staff_invitations WHERE setup_ownership < ${ownership}`;
}, transaction);

const pending = rowsOf(Schema.Struct({ id: Schema.String, expiresAt: Schema.Int }));

export const inviteFirstOwner = Effect.fn("inviteFirstOwner")(function* (
  { email: text, replace }: { readonly email: string; readonly replace: string | null },
  authority:
    | { readonly kind: "hosted"; readonly ownership: number }
    | { readonly kind: "standalone" | "local" },
) {
  const email = yield* cleanAddress(text);
  const { sql } = yield* Database;
  const { definition } = (yield* Call).release;
  const ownership = authority.kind === "hosted" ? authority.ownership : 0;
  const [setup] = yield* sql`SELECT 1 FROM staff_setup WHERE initialized_at IS NOT NULL
    UNION ALL SELECT 1 FROM staff_users LIMIT 1`;
  if (setup) return { status: "initialized" } as const;
  const [current] = yield* sql`SELECT 1 FROM staff_setup WHERE ownership = ${ownership}`;
  if (!current) return yield* stale();
  const [previous] = yield* pending(sql`SELECT id, expires_at AS expiresAt FROM staff_invitations
    WHERE setup_ownership IS NOT NULL AND expires_at > ${yield* Clock.currentTimeMillis}`);
  if (previous && replace === null) return { status: "pending", ...previous } as const;
  if (replace !== null && previous?.id !== replace)
    return yield* new Refusal({
      code: "condition",
      message: "That invitation is no longer pending. Check the current invitation.",
    });
  if (authority.kind === "hosted" && !definition.email)
    return yield* new Refusal({
      code: "condition",
      message: "Set up email on this site before inviting the first Studio owner.",
    });

  yield* sql`DELETE FROM staff_invitations WHERE setup_ownership IS NOT NULL`;
  const { id, url, expiresAt } = yield* addInvitation({
    email,
    role: ownerRole,
    invitedBy: null,
    setup: { ownership, studio: (yield* Studio).linkTo("/") },
  });
  const { statement } = yield* lineFor({
    operation: "staff.invite_first_owner",
    did: "staff.staff.did.staff.invite_first_owner",
    thing: yield* onlyRefusals(memberThing({ email })),
  });
  yield* statement;
  if (!definition.email || authority.kind === "local")
    return { status: "handoff", id, url, expiresAt } as const;
  yield* (yield* Email).tellStaff(ownerEmail, () => ({ site: definition.name, link: url }), {
    to: email,
    secret: { until: expiresAt },
  });
  return { status: "queued", id, expiresAt } as const;
}, transaction);
