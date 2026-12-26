import { type Needs, permissionsIn } from "@repo/definition";
import { type Json, withoutAmounts } from "@repo/definition/wire";
import { neededFor, permissionsOf } from "@repo/module/contract";
import {
  activityAt,
  answering,
  dispatcherOf,
  messageReader,
  type RunnableOperation,
  staffNeedsOf,
  type Answer,
} from "@repo/module/host";
import {
  asStaff,
  Call,
  checkNeeds,
  type Module,
  forReader,
  onlyRefusals,
  readerFor,
  Refusal,
  seesAmounts,
  staffRefusal,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { Browser, Browsers } from "./browser/browser.ts";
import { ownOperations, signInOperations } from "./calls.ts";
import { checkCode } from "./sign-in/codes.ts";
import { Member, readMember, staffOf } from "./team/member.ts";
import { forStaff } from "./texts/staff/index.ts";

const Message = Schema.Struct({
  call: Schema.String,
  input: Schema.Json,
  /** From their authenticator app, for something that asks for one each time. */
  code: Schema.optionalKey(Schema.String),
});
const readMessage = messageReader(Message);

/**
 * Only a page on the Runtime's own address may ask. A browser adds `Origin` to every POST, and no
 * page can change it.
 */
function isFromStudio({ headers, url }: Request) {
  const site = headers.get("Sec-Fetch-Site");
  return headers.get("Origin") === new URL(url).origin && (site === null || site === "same-origin");
}

const answerJson = (answer: Answer, status: number, cookies: readonly string[]) =>
  HttpServerResponse.raw(
    Response.json(answer, {
      status,
      headers: [
        ["Cache-Control", "no-store"],
        ...cookies.map((cookie): [string, string] => ["Set-Cookie", cookie]),
      ],
    }),
  );

const refusedAnswer = (refusal: Refusal): Answer => ({
  refused: Schema.encodeSync(Refusal)(refusal),
});

/** Does something for the browser that sends this request, if one of Studio's pages asked. */
const forBrowser = <E, R>(work: Effect.Effect<Answer, E | Refusal, R>) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.toWeb(yield* HttpServerRequest.HttpServerRequest).pipe(
      Effect.orDie,
    );
    const browser = (yield* Browsers).open(request);
    if (!isFromStudio(request)) {
      const strange = staffRefusal("not_allowed", forStaff.said("onlyStudio"));
      return answerJson(refusedAnswer(strange), 403, []);
    }
    const answer = yield* work.pipe(
      Effect.catchIf(Schema.is(Refusal), (refusal) => Effect.succeed(refusedAnswer(refusal))),
      Effect.provideService(Browser, browser),
    );
    const reader = yield* readerFor(browser.language);
    const inTheirs = "refused" in answer ? { refused: forReader(answer.refused, reader) } : answer;
    return answerJson(inTheirs, 200, browser.newCookies());
  });

/** What a browser can ask before anybody has signed in. */
export const answerSignIn = (() => {
  const { answer } = dispatcherOf([], signInOperations);
  return forBrowser(
    Effect.flatMap(readMessage, ({ message }) => answer(message.call, message.input)),
  );
})();

const signedInMember = Effect.gen(function* () {
  const member = yield* readMember;
  return member ?? (yield* staffRefusal("signed_out", forStaff.said("signInFirst")));
});

/** Answers a request of Studio that isn't a call, such as one part of an upload. Everybody may. */
export const answerSignedIn = <R>(work: Effect.Effect<Json, Refusal, Call | R>) =>
  forBrowser(
    Effect.gen(function* () {
      const staff = staffOf(yield* signedInMember, (yield* Browser).language);
      return yield* answering(work).pipe(
        Effect.provideService(Call, {
          ...(yield* Call),
          ...asStaff(staff),
        }),
      );
    }),
  );

type OwnServices =
  (typeof ownOperations)[number] extends RunnableOperation<infer Services> ? Services : never;

/** A collection that the site doesn't have any more is no question of roles. */
const checkCollection = Effect.fnUntraced(function* (needs: Needs) {
  const { definition } = (yield* Call).release;
  const known = permissionsIn(definition);
  if (permissionsOf(needs).every((one) => known.has(one))) return;
  return yield* staffRefusal("not_found", forStaff.said("partGone"));
});

/** Runs what staff ask of these modules for the member who is signed in, if they may do that. */
export const answerStaff = <Services = never>(modules: readonly Module<Services>[]) => {
  const groups = modules.flatMap(({ staff }) => staff ?? []);
  const openToStaff = [
    ...modules.flatMap(({ operations }) => operations ?? []),
    ...ownOperations,
  ].flatMap((one) => (one.about.who.staff ? [{ ...one, needed: one.about.who.staff }] : []));
  const { answer } = dispatcherOf<Services | OwnServices>(groups, openToStaff);
  const needs = new Map([
    ...openToStaff.map(({ name, needed }) => [name, needed] as const),
    ...groups.flatMap(({ requests }) =>
      [...requests].map(([tag, call]) => {
        const needed = staffNeedsOf(call);
        // It stops the Runtime from starting, so no call can be open by mistake.
        if (!needed) throw new Error(`The staff call ${tag} doesn't say what it needs.`);
        return [tag, needed] as const;
      }),
    ),
  ]);

  const own: Module<Services | OwnServices> = {
    id: "staff",
    migrations: [],
    operations: ownOperations,
  };
  const logging = activityAt<Services | OwnServices>("staff", [...modules, own]);

  const run = Effect.fnUntraced(function* (message: typeof Message.Type, files: readonly File[]) {
    const { call, input, code } = message;
    const member = yield* Member;
    // Without an app there is no code that could be right.
    const sent = member.hasAuthenticator ? code : undefined;
    if (sent !== undefined) yield* onlyRefusals(checkCode(sent));
    const staff = staffOf(member, (yield* Browser).language, sent !== undefined);
    const needed = needs.get(call);
    if (needed && Predicate.isObject(needed.can)) yield* checkCollection(neededFor(needed, input));
    if (needed) yield* checkNeeds(staff, { operation: call, needs: needed, input });
    const given = { ...(yield* Call), ...asStaff(staff), files };
    const answered = yield* logging(call, input, answer(call, input)).pipe(
      Effect.provideService(Call, given),
    );
    return "ok" in answered && !seesAmounts(given) ? { ok: withoutAmounts(answered.ok) } : answered;
  });

  return forBrowser(
    Effect.gen(function* () {
      // Before the message is read, so that a stranger can't make the Runtime hold large files.
      const member = yield* signedInMember;
      const { message, files } = yield* readMessage;
      return yield* run(message, files).pipe(Effect.provideService(Member, member));
    }),
  );
};
