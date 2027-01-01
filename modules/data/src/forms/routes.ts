import type { Accounts, CurrentAccount } from "@repo/accounts";
import { inputsOf, labelOf, sentByVisitors } from "@repo/definition";
import { write } from "@repo/definition/texts";
import { formInputs, challengeToken, formProtected, turnstileAction } from "@repo/definition/wire";
import type { Email } from "@repo/email";
import type { Files } from "@repo/files";
import {
  Call,
  Turnstile,
  recordVerification,
  verifySubmission,
  type Database,
  type Events,
  type Jobs,
  type Limits,
  type Modules,
  type Site,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { hadNoAnswer } from "../checks/ask-site.ts";
import { onlyLooks } from "../previews/previews.ts";
import { Collections } from "../schema/collections.ts";
import { forVisitors } from "../texts/index.ts";
import { notSent, senderOf, sent } from "./answer.ts";
import { questionsOf } from "./questions.ts";
import { thanksFor } from "./settings.ts";
import { findSpam, mayStillSend } from "./spam.ts";
import { submit } from "./submit.ts";
import { turnstileScript } from "./turnstile.ts";

type Services =
  | Database
  | Files
  | Accounts
  | CurrentAccount
  | Collections
  | Events
  | Email
  | Jobs
  | Limits
  | Modules
  | Site;

/** All files of one form are in memory while they are saved. */
const mostBytes = 60 * 1024 * 1024;

const requested = Effect.gen(function* () {
  const { form = "" } = yield* HttpRouter.params;
  const collection = (yield* Collections.all).get(form);
  const request = yield* HttpServerRequest.toWeb(yield* HttpServerRequest.HttpServerRequest);
  return {
    form,
    request,
    collection: collection?.definition.made === "form" ? collection : undefined,
  };
});

const showQuestions = Effect.gen(function* () {
  const { collection } = yield* requested;
  if (!collection) return HttpServerResponse.text("There is no such form.", { status: 404 });
  const { [collection.name]: questions = [] } = yield* questionsOf({ forms: [collection.name] });
  return HttpServerResponse.jsonUnsafe(
    {
      questions,
      turnstile: formProtected((yield* Call).release.definition, collection.name),
      inputs: inputsOf(sentByVisitors(collection.definition.fields)),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
});

const receive = Effect.gen(function* () {
  const { form: name, request, collection } = yield* requested;
  const sender = senderOf(request, name, (yield* Call).release.definition);
  const { language } = sender.visit;
  const say = forVisitors.in(language);
  const refuse = (status: number, message: string) => notSent(sender, { status, message });

  if (!collection) return yield* refuse(404, say("form.gone"));
  if (yield* onlyLooks) return yield* refuse(403, say("form.preview"));
  if (Number(request.headers.get("Content-Length") ?? 0) > mostBytes)
    return yield* refuse(413, say("form.tooLarge"));
  const protectedForm = formProtected((yield* Call).release.definition, collection.name);
  if (!(yield* mayStillSend(collection.name))) {
    if (protectedForm) yield* recordVerification("form", "limited");
    return yield* refuse(429, say("form.tooOften"));
  }
  const form = yield* Effect.option(Effect.tryPromise(() => request.formData()));
  if (form._tag === "None") return yield* refuse(400, say("form.unreadable"));
  const spam = yield* findSpam(request, form.value, protectedForm);
  if (spam) return yield* refuse(422, say(`form.${spam}`));

  const { [collection.name]: questions = [] } = yield* questionsOf({ forms: [collection.name] });
  const revisions = form.value.getAll(formInputs.questions);
  if (revisions.length > 1 || revisions[0] !== questions[0]?.revision)
    return yield* refuse(409, say("form.changed"));
  if (protectedForm) {
    const result = yield* verifySubmission("form", {
      hostname: new URL(request.url).hostname,
      action: yield* Effect.promise(() => turnstileAction("form", collection.name)),
      token: challengeToken(form.value),
    }).pipe(Effect.result);
    if (result._tag === "Failure") {
      const { code, says, message } = result.failure;
      return yield* refuse(code === "condition" ? 503 : 422, write(says ?? message, language));
    }
    form.value.delete(formInputs.turnstile);
  }
  return yield* submit(collection, questions, form.value, {
    language: language.tag,
    locale: sender.locale,
  }).pipe(
    Effect.andThen(thanksFor({ form: collection.name, language: language.tag })),
    Effect.flatMap((thanks) => sent(sender, collection.name, thanks)),
    Effect.catchTag("Refusal", (refusal) => {
      const { says, problems = [], fields = [] } = refusal;
      if (hadNoAnswer(refusal)) return refuse(503, say("form.notNow"));
      // The rule of the site has a sentence that belongs to no input.
      if (says !== undefined && !problems.length && !fields.length)
        return refuse(422, write(says, language));
      const errors = problems.length
        ? // A form has no lists, so the path of a value is the name of its input.
          [...Map.groupBy(problems, ({ path }) => path)].map(([field, all]) => ({
            field,
            label: all[0]?.label ?? "",
            message: write(
              all.map(({ says, message }) => says ?? message),
              language,
            ),
          }))
        : // What they chose is gone in the meantime.
          fields.map((field) => ({
            field,
            label: labelOf(field, collection.definition.fields?.[field] ?? {}),
            message: say("form.another"),
          }));
      return notSent(sender, {
        status: 422,
        message: say("form.check"),
        errors,
      });
    }),
  );
});

/** Where `<Form>` sends what a visitor wrote, with JavaScript or without. */
export const formRoutes = HttpRouter.use(
  Effect.fnUntraced(function* (router) {
    const services = yield* Effect.context<Services>();
    const answer = <E>(
      work: Effect.Effect<
        HttpServerResponse.HttpServerResponse,
        E,
        Services | Call | HttpServerRequest.HttpServerRequest | HttpRouter.RouteContext
      >,
    ) => work.pipe(Effect.orDie, Effect.provideContext(services));
    yield* router.add(
      "GET",
      "/pakshi/turnstile.js",
      Effect.succeed(HttpServerResponse.text(turnstileScript, { contentType: "text/javascript" })),
    );
    yield* router.add(
      "GET",
      "/pakshi/turnstile",
      answer(
        Effect.gen(function* () {
          const request = yield* HttpServerRequest.toWeb(
            yield* HttpServerRequest.HttpServerRequest,
          );
          const service = yield* Turnstile;
          const sitekey =
            service &&
            (yield* Effect.tryPromise(() => service.sitekey(new URL(request.url).hostname)).pipe(
              Effect.orElseSucceed(() => null),
            ));
          return HttpServerResponse.jsonUnsafe(
            { sitekey },
            { status: sitekey ? 200 : 503, headers: { "Cache-Control": "no-store" } },
          );
        }),
      ),
    );
    yield* router.add("GET", "/pakshi/forms/:form", answer(showQuestions));
    yield* router.add("POST", "/pakshi/forms/:form", answer(receive));
  }),
);
