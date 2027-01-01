import { actionCaller, answerSelection, onlyLooks } from "@repo/data/runtime";
import { PressedBySchema } from "@repo/definition/schema";
import {
  appUserHeader,
  type CallAnswer,
  type Json,
  rememberGuestHeader,
} from "@repo/definition/wire";
import { neededFor } from "@repo/module/contract";
import {
  activityAt,
  answerRefusal,
  dispatcherOf,
  isForSite,
  isReading,
  messageReader,
  staffNeedsOf,
  worksInPreview,
} from "@repo/module/host";
import { Call, mayDo, needsCode, Refusal, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Schema from "effect/Schema";

import { calling } from "../calling.ts";
import { againHeader } from "../door.ts";
import { forInstalled, modules } from "../modules.ts";
import { forStaff } from "../texts/staff/index.ts";

/**
 * After a rollback an older site asks a newer Runtime, so a key that comes later must be optional.
 * One that guards something, as `pressedBy` and `actor` do, is required all the same: a site that doesn't send
 * it is refused, and never taken for one where nobody pressed a button.
 */
export const SiteMessage = Schema.Struct({
  call: Schema.String,
  input: Schema.Json,
  /** Also there when the business asks, because the answer can end up in their browser. */
  visitor: Schema.NullOr(
    Schema.Struct({
      analytics: Schema.optionalKey(Schema.String),
      session: Schema.NullOr(Schema.String),
      guest: Schema.NullOr(Schema.String),
      preview: Schema.NullOr(Schema.String),
      address: Schema.NullOr(Schema.String),
    }),
  ),
  extension: Schema.NullOr(Schema.String),
  run: Schema.NullOr(Schema.String),
  pressedBy: Schema.NullOr(PressedBySchema),
  actor: Schema.Literals(["visitor", "business"]),
  inQuery: Schema.optionalKey(Schema.Boolean),
  inCheck: Schema.optionalKey(Schema.Boolean),
});
const readMessage = messageReader(SiteMessage);

function siteCalls(parts: typeof modules) {
  const groups = parts.flatMap(({ calls }) => calls ?? []);
  // Only staff can publish, even when site code acts for the business.
  const operations = parts
    .flatMap((one) => one.operations ?? [])
    .filter(({ about }) => isForSite(about.who));
  return { groups, operations };
}

const dispatch = forInstalled((parts) => {
  const { groups, operations } = siteCalls(parts);
  const { answer } = dispatcherOf(groups, operations);
  const { around } = activityAt("site", parts);
  return { answer, around };
});

const { groups, operations } = siteCalls(modules);
const known = new Map(operations.map(({ name, about }) => [name, about]));
const calls = new Map(groups.flatMap(({ requests }) => [...requests]));
const reads = new Set([
  ...[...calls].flatMap(([name, call]) => (isReading(call) ? [name] : [])),
  ...[...known].flatMap(([name, { reads: only }]) => (only ? [name] : [])),
]);

const openInPreview = new Set([
  ...[...calls].flatMap(([name, call]) => (worksInPreview(call) ? [name] : [])),
  ...[...known].flatMap(([name, { inPreview }]) => (inPreview ? [name] : [])),
]);

/** The types of `site` don't have it either, and this holds without them. */
const refuseVisitor = Effect.fnUntraced(function* (name: string) {
  const operation = known.get(name);
  if ((yield* Call).actor === "visitor" && (yield* Call).visitor === null)
    return yield* new Refusal({
      code: "invalid",
      message: `This runs without a visitor, so nobody asks for ${name}.`,
      fix: "Ask with site.system, which acts for the business.",
    });
  if ((yield* Call).actor !== "visitor" || !operation || operation.who.visitor) return;
  return yield* new Refusal({
    code: "invalid",
    message: `A visitor can't ask for ${name}.`,
    fix: "Ask with site.system, which acts for the business, once you know that this visitor may have it.",
  });
});

/** Whoever only looks at a draft or a build must not book, pay or send anything by accident. */
const refuseInPreview = Effect.fnUntraced(function* (call: string) {
  if (openInPreview.has(call) || !(yield* onlyLooks)) return;
  return yield* new Refusal({
    code: "preview",
    message: "This is a preview, so nothing is saved, sent or paid.",
  });
});

/**
 * Any link can lead a visitor to a page, and a page asks its queries at once. So none of them does
 * something in the name of the visitor. The business may, as when it counts who came.
 */
const isChangeInQuery = ({ call, actor, inQuery = false }: typeof SiteMessage.Type) =>
  inQuery && actor === "visitor" && !openInPreview.has(call);

/**
 * actionCaller checks the original member's access to the action. Operations such as a refund also
 * require their own permission and a code. Studio must ask for the code before the button runs.
 */
const refuseForStaff = Effect.fnUntraced(function* (operation: string, input: Json) {
  const { pressedBy } = yield* Call;
  const [call, about] = [calls.get(operation), known.get(operation)];
  const needs = about ? about.who.staff : call && staffNeedsOf(call);
  if (!pressedBy || !needs) return;
  const asked = { operation, needs, input };
  if (!needsCode(asked)) return;
  const permission = neededFor(needs, input);
  if (mayDo(pressedBy, permission) && pressedBy.passedSecondStep) return;
  return yield* staffRefusal("not_allowed", forStaff.said("noRefund"), {
    fix: `Add needs: ${JSON.stringify(permission)} to the button that runs this, so that Studio hides it from others and asks for the code first.`,
  });
});

/** Everything that the site's server code asks for. Only the site's own binding reaches it. */
export const siteRoutes = HttpRouter.add(
  "POST",
  "/call",
  Effect.gen(function* () {
    const { message, files } = yield* readMessage;
    const { call, input, visitor: browser, inQuery: _, inCheck = false, ...caller } = message;
    if (caller.pressedBy?.selection !== undefined) {
      const answer = yield* calling(
        caller,
        answerSelection(call, input).pipe(Effect.catchTag("Refusal", answerRefusal)),
      );
      return HttpServerResponse.jsonUnsafe(answer);
    }
    if (isChangeInQuery(message))
      return HttpServerResponse.jsonUnsafe({
        failed: `${call} changes something, and a query only reads, because any link can lead to its page. Do this in an action().`,
      } satisfies CallAnswer);
    if (inCheck && !reads.has(call))
      return HttpServerResponse.jsonUnsafe({
        failed: `${call} changes something, and a site.check() only looks, because the entry may still be refused. Do this in site.on(), once it is saved.`,
      } satisfies CallAnswer);
    // Without a visitor, every module takes the one who asks for the business.
    const visitor = caller.actor === "visitor" ? browser : null;
    const { headers } = yield* HttpServerRequest.HttpServerRequest;
    if (headers[againHeader.toLowerCase()] !== undefined && !reads.has(call))
      return HttpServerResponse.text(`Nobody knows whether ${call} was done.`, { status: 503 });
    let isRemembered = false;
    const rememberGuest = () => {
      isRemembered = true;
    };
    const body = yield* calling(
      {
        ...caller,
        visitor,
        browser,
        files,
        rememberGuest,
        appUser: headers[appUserHeader.toLowerCase()],
      },
      Effect.andThen(
        Effect.all([refuseVisitor(call), refuseInPreview(call), refuseForStaff(call, input)]),
        // What the code of a button does is done by whoever pressed it.
        Effect.flatMap(dispatch, ({ around, answer }) =>
          message.pressedBy
            ? around(call, input, answer(call, input), { together: message.pressedBy.press })
            : answer(call, input),
        ),
      ).pipe(
        Effect.provideServiceEffect(Call, actionCaller(call, reads.has(call))),
        Effect.catchTag("Refusal", answerRefusal),
      ),
    );
    return HttpServerResponse.jsonUnsafe(
      body,
      isRemembered ? { headers: { [rememberGuestHeader]: "1" } } : {},
    );
  }).pipe(
    Effect.catchTag("Refusal", ({ message }) =>
      Effect.succeed(HttpServerResponse.jsonUnsafe({ failed: message } satisfies CallAnswer)),
    ),
  ),
);
