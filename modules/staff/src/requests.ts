import type { Json } from "@repo/definition/wire";
import {
  answering,
  dispatcherOf,
  inLanguage,
  messageReader,
  type RunnableOperation,
  staffNeedsOf,
  type AnyCalls,
  type Answer,
} from "@repo/module/host";
import { asStaff, Call, checkRights, Refusal, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Schema from "effect/Schema";

import { Browser, Browsers } from "./browser/browser.ts";
import { SignInCalls } from "./contract/index.ts";
import { Member, readMember, staffOf } from "./team/member.ts";

const readMessage = messageReader(Schema.Struct({ call: Schema.String, input: Schema.Json }));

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
      const strange = staffRefusal("not_allowed", {
        en: "Only Studio's own pages can ask this.",
        fr: "Seules les pages de Studio peuvent demander cela.",
      });
      return answerJson(refusedAnswer(strange), 403, []);
    }
    const answer = yield* work.pipe(
      Effect.catchIf(Schema.is(Refusal), (refusal) => Effect.succeed(refusedAnswer(refusal))),
      Effect.provideService(Browser, browser),
    );
    const inTheirs =
      "refused" in answer ? { refused: inLanguage(answer.refused, browser.language) } : answer;
    return answerJson(inTheirs, 200, browser.newCookies());
  });

/** What a browser can ask before anybody has signed in. */
export const answerSignIn = (() => {
  const { answer } = dispatcherOf([SignInCalls]);
  return forBrowser(
    Effect.flatMap(readMessage, ({ message }) => answer(message.call, message.input)),
  );
})();

const signedInMember = Effect.gen(function* () {
  const member = yield* readMember;
  return (
    member ??
    (yield* staffRefusal("signed_out", {
      en: "You were signed out. Sign in and try again.",
      fr: "Votre session a pris fin. Connectez-vous et réessayez.",
    }))
  );
});

/** Answers a request of Studio that isn't a call, such as one part of an upload. Every role may. */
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

/** Runs one of these calls for the member of staff who is signed in, if their role has its area. */
export const answerStaff = <Services = never>(
  groups: readonly AnyCalls[],
  operations: readonly RunnableOperation<Services>[],
) => {
  const forStaff = operations.flatMap((one) => {
    const needed = one.about.who.staff;
    return needed ? [{ ...one, needed }] : [];
  });
  const { answer } = dispatcherOf(groups, forStaff);
  const needs = new Map([
    ...forStaff.map(({ name, needed }) => [name, needed] as const),
    ...groups.flatMap(({ requests }) =>
      [...requests].map(([tag, call]) => {
        const needed = staffNeedsOf(call);
        // It stops the Runtime from starting, so no call can be open by mistake.
        if (!needed) throw new Error(`The staff call ${tag} doesn't say which area it needs.`);
        return [tag, needed] as const;
      }),
    ),
  ]);

  const run = Effect.fnUntraced(function* (tag: string, input: Json, files: readonly File[]) {
    const staff = staffOf(yield* Member, (yield* Browser).language);
    const needed = needs.get(tag);
    if (needed) yield* checkRights(staff, needed);
    return yield* answer(tag, input).pipe(
      Effect.provideService(Call, { ...(yield* Call), ...asStaff(staff), files }),
    );
  });

  return forBrowser(
    Effect.gen(function* () {
      // Before the message is read, so that a stranger can't make the Runtime hold large files.
      const member = yield* signedInMember;
      const { message, files } = yield* readMessage;
      return yield* run(message.call, message.input, files).pipe(
        Effect.provideService(Member, member),
      );
    }),
  );
};
