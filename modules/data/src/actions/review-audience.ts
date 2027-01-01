import { resolveDestinations } from "@repo/accounts/runtime";
import type { Json } from "@repo/definition/wire";
import type { email } from "@repo/email/contract";
import type { InputOf } from "@repo/module/contract";
import {
  Call,
  hash,
  onlyRefusals,
  Refusal,
  releaseIdentity,
  staffRefusal,
} from "@repo/module/runtime";
import { reviewSession } from "@repo/staff/runtime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";

import { forStaff } from "../texts/staff/index.ts";
import { selectAudience } from "./audience.ts";

function ordered(value: Json): Json {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(ordered);
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, item]) => [key, ordered(item)]),
  );
}

/** Selection may wait for the site. Only the resolved destinations belong to a later approval. */
export const reviewAudience = Effect.fnUntraced(function* ({
  id,
  revision,
  audience,
  input,
}: InputOf<typeof email, "preview_audience">) {
  const { staff, release } = yield* Call;
  const denied = () =>
    new Refusal({ code: "not_allowed", message: "This audience is unavailable." });
  const live = yield* releaseIdentity("live");
  if (!staff || live?.number !== release.number) return yield* denied();
  const session = yield* reviewSession;
  const selection = yield* selectAudience(audience, input, session.check).pipe(
    Effect.catchTag("SiteFailed", () =>
      staffRefusal("condition", forStaff.said("audience.failed")),
    ),
  );
  const check = Effect.gen(function* () {
    yield* session.check;
    if (!Equal.equals(live, yield* releaseIdentity("live"))) return yield* denied();
  }).pipe(onlyRefusals);
  const { counts, destinations } = yield* resolveDestinations(selection);
  const comparison = yield* hash(
    "email.preview_audience",
    id,
    revision,
    audience,
    JSON.stringify(ordered(input)),
    staff.id,
    session.id,
    session.revision,
    JSON.stringify([staff.role, staff.permissions.toSorted(), live.number, live.prepared_at]),
    JSON.stringify(counts),
    JSON.stringify(destinations.toSorted((a, b) => (a.email < b.email ? -1 : 1))),
  );
  return { counts, comparison, destinations, check };
}, onlyRefusals);
