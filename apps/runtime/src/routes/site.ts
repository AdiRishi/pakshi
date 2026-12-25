import { onlyLooks } from "@repo/data/runtime";
import { StaffRightsSchema } from "@repo/definition/schema";
import type { CallAnswer } from "@repo/definition/wire";
import { dispatcherOf, isReading, messageReader, staffNeedsOf } from "@repo/module/host";
import { Call, checkRights, Refusal, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Schema from "effect/Schema";

import { calling } from "../calling.ts";
import { modules } from "../modules.ts";

/**
 * After a rollback an older site asks a newer Runtime, so a key that comes later must be optional.
 * One that guards something, as `pressedBy` does, is required all the same: a site that doesn't send
 * it is refused, and never taken for one where nobody pressed a button.
 */
const Message = Schema.Struct({
  call: Schema.String,
  input: Schema.Json,
  visitor: Schema.NullOr(
    Schema.Struct({
      session: Schema.NullOr(Schema.String),
      guest: Schema.NullOr(Schema.String),
      preview: Schema.NullOr(Schema.String),
      address: Schema.NullOr(Schema.String),
    }),
  ),
  extension: Schema.NullOr(Schema.String),
  run: Schema.NullOr(Schema.String),
  pressedBy: Schema.NullOr(StaffRightsSchema),
});
const readMessage = messageReader(Message);

const groups = modules.flatMap(({ calls }) => calls ?? []);
const { answer } = dispatcherOf(groups);
const known = new Map(groups.flatMap(({ requests }) => [...requests]));
const reads = new Set([...known].flatMap(([name, call]) => (isReading(call) ? [name] : [])));

/** Whoever only looks at a draft or a build must not book, pay or send anything by accident. */
const refuseInPreview = Effect.fnUntraced(function* (call: string) {
  if (reads.has(call) || !(yield* onlyLooks)) return;
  return yield* new Refusal({
    code: "preview",
    message: "This is a preview, so nothing is saved, sent or paid.",
  });
});

/** The code of a button can do only what whoever pressed it may do in Studio itself. */
const refuseForStaff = Effect.fnUntraced(function* (name: string) {
  const { pressedBy } = yield* Call;
  const call = known.get(name);
  const needs = call && staffNeedsOf(call);
  if (!pressedBy || !needs) return;
  yield* checkRights(pressedBy, needs).pipe(
    Effect.mapError((refusal) => {
      const { code, words } = refusal;
      // Only money that goes back asks for a second step.
      if (!needs.secondStep || !words) return refusal;
      return staffRefusal(code, {
        en: `${words.en} Somebody who may give money back can do it under Payments.`,
        fr: `${words.fr} Quelqu'un qui peut rembourser peut le faire sous « Paiements ».`,
      });
    }),
  );
});

/** Everything that the site's server code asks for. Only the site's own binding reaches it. */
export const siteRoutes = HttpRouter.add(
  "POST",
  "/call",
  Effect.gen(function* () {
    const { message, files } = yield* readMessage;
    const { call, input, ...caller } = message;
    let isRemembered = false;
    const rememberGuest = () => {
      isRemembered = true;
    };
    const body = yield* calling(
      { ...caller, files, rememberGuest },
      Effect.andThen(
        Effect.all([refuseInPreview(call), refuseForStaff(call)]),
        answer(call, input),
      ).pipe(
        Effect.catchTag("Refusal", (refusal) =>
          Effect.succeed({ refused: Schema.encodeSync(Refusal)(refusal) }),
        ),
      ),
    );
    return HttpServerResponse.jsonUnsafe(
      body,
      isRemembered ? { headers: { "Pakshi-Remember-Guest": "1" } } : {},
    );
  }).pipe(
    Effect.catchTag("Refusal", ({ message }) =>
      Effect.succeed(HttpServerResponse.jsonUnsafe({ failed: message } satisfies CallAnswer)),
    ),
  ),
);
