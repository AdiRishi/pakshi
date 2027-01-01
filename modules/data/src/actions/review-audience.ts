import { resolveDestinations } from "@repo/accounts/runtime";
import type { Json } from "@repo/definition/wire";
import type { email } from "@repo/email/contract";
import type { InputOf } from "@repo/module/contract";
import { hash, onlyRefusals, staffRefusal } from "@repo/module/runtime";
import { reviewSession } from "@repo/staff/runtime";
import * as Effect from "effect/Effect";

import { forStaff } from "../texts/staff/index.ts";
import { prepareAudience } from "./audience.ts";

function ordered(value: Json): Json {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(ordered);
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, item]) => [key, ordered(item)]),
  );
}

/** Check access before a receipt lookup. Only an unconfirmed request needs the site callback. */
export const reviewAudience = Effect.fnUntraced(function* (
  request: InputOf<typeof email, "preview_audience"> | InputOf<typeof email, "send_draft">,
) {
  const { id, revision, audience, input } = request;
  const nonce =
    "comparison" in request
      ? request.comparison.slice(0, request.comparison.indexOf("."))
      : crypto.randomUUID();
  const session = yield* reviewSession;
  const { staff, live, check, select } = yield* prepareAudience(audience, input, session.check);
  const binding = yield* hash(
    "email.preview_audience",
    nonce,
    id,
    revision,
    audience,
    JSON.stringify(ordered(input)),
    staff.id,
    session.id,
    session.revision,
    JSON.stringify([staff.role, staff.permissions.toSorted(), live.number, live.prepared_at]),
  );
  const review = Effect.gen(function* () {
    const selection = yield* select.pipe(
      Effect.catchTag("SiteFailed", () =>
        staffRefusal("condition", forStaff.said("audience.failed")),
      ),
    );
    const { counts, destinations } = yield* resolveDestinations(selection);
    const digest = yield* hash(
      binding,
      JSON.stringify(counts),
      JSON.stringify(destinations.toSorted((a, b) => (a.email < b.email ? -1 : 1))),
    );
    return { counts, comparison: `${nonce}.${digest}`, destinations };
  }).pipe(onlyRefusals);
  return { binding, check, review };
}, onlyRefusals);
