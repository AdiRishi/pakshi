import { isModulePermission } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import type { StaffNeeds } from "@repo/module/contract";
import type { RunnableOperation } from "@repo/module/host";
import {
  Call,
  checkRights,
  Database,
  hash,
  mayDo,
  Site,
  staffRefusal,
  type Staff,
} from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Member } from "./team/member.ts";
import { forStaff } from "./texts/staff/index.ts";

export const ModuleAction = Schema.Union([
  Schema.Literal("review"),
  Schema.Struct({ label: Schema.String, confirmation: Schema.String }),
]);

interface Proposal {
  readonly page: string;
  readonly call: string;
  readonly input: Json;
  readonly action: typeof ModuleAction.Type;
  readonly needed: StaffNeeds;
  readonly review: NonNullable<RunnableOperation<never>["review"]>;
}

const reviewLasts = 10 * 60_000;
const isObject = Schema.is(Schema.JsonObject);
const changed = () => staffRefusal("condition", forStaff.said("action.changed"));

/** A confirmation belongs to this session and release, and can be used only once. */
export const moduleAction = Effect.fnUntraced(function* (
  { page, call, input, action, needed: { can }, review }: Proposal,
  staff: Staff,
  runtimeVersion: string,
) {
  const { release } = yield* Call;
  const { handlers, modules } = release.definition;
  const screen = handlers.pages?.find(({ name }) => name === page);
  const installed = Object.values(modules ?? {}).find(
    ({ id }) => page.startsWith(`${id}/`) && call.startsWith(`${id}.`),
  );
  if (
    !screen ||
    !installed ||
    !mayDo(staff, screen.needs) ||
    typeof (yield* Site).studioPages?.[page] !== "string" ||
    typeof can !== "string" ||
    !isModulePermission(installed.id, can) ||
    !mayDo(staff, can)
  )
    return yield* staffRefusal("not_allowed", forStaff.said("partGone"));
  const label = installed.permissions?.[can];
  if (!label) return yield* staffRefusal("not_allowed", forStaff.said("partGone"));
  if (!isObject(input)) return yield* staffRefusal("invalid", forStaff.said("action.changed"));
  const { session } = yield* Member;
  const { sql } = yield* Database;
  const confirmation = action === "review" ? crypto.randomUUID() : action.confirmation;
  const digest = yield* hash(
    confirmation,
    session,
    String(release.number),
    runtimeVersion,
    page,
    call,
    can,
    label,
    JSON.stringify(input),
  );
  const now = yield* Clock.currentTimeMillis;
  if (action === "review") {
    yield* review(input);
    yield* sql`INSERT INTO staff_module_actions (digest, expires_at) VALUES (${digest}, ${now + reviewLasts})`;
    return { ok: { page, call, input, label, confirmation } } as const;
  }

  yield* checkRights(staff, screen.needs);
  if (action.label !== label) return yield* changed();
  const [used] =
    yield* sql`DELETE FROM staff_module_actions WHERE digest = ${digest} AND expires_at > ${now} RETURNING digest`;
  if (!used) return yield* changed();
  return { action: label, needs: can } as const;
});
