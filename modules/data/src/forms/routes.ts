import type { Accounts, CurrentAccount } from "@repo/accounts";
import { labelOf } from "@repo/definition";
import type { Files } from "@repo/files";
import type { Colours } from "@repo/pages";
import { Call, type Database, type Events, type Jobs, type Limits } from "@repo/runtime";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { currentPreview } from "../previews/previews.ts";
import { Collections } from "../schema/collections.ts";
import { notSent, senderOf, sent } from "./answer.ts";
import { questionsOf } from "./questions.ts";
import { findSpam, mayStillSend } from "./spam.ts";
import { submit } from "./submit.ts";
import { formTexts, type FormText } from "./texts.ts";

type Services =
  | Colours
  | Database
  | Files
  | Accounts
  | CurrentAccount
  | Collections
  | Events
  | Jobs
  | Limits;

/** All files of one form are in memory while they are saved. */
const mostBytes = 60 * 1024 * 1024;

const requested = Effect.gen(function* () {
  const { form = "" } = yield* HttpRouter.params;
  const collection = (yield* (yield* Collections).all).get(form);
  const request = yield* HttpServerRequest.toWeb(yield* HttpServerRequest.HttpServerRequest);
  return { request, collection: collection?.definition.made === "form" ? collection : undefined };
});

const showQuestions = Effect.gen(function* () {
  const { collection } = yield* requested;
  if (!collection) return HttpServerResponse.text("There is no such form.", { status: 404 });
  const { [collection.name]: questions = [] } = yield* questionsOf({ forms: [collection.name] });
  return HttpServerResponse.jsonUnsafe({ questions }, { headers: { "Cache-Control": "no-store" } });
});

const receive = Effect.gen(function* () {
  const { request, collection } = yield* requested;
  const sender = senderOf(request, (yield* Call).release.definition.languages);
  const speech = sender.visit.language.texts;
  const texts = formTexts[speech];
  const refuse = (status: number, text: FormText) =>
    notSent(sender, { status, message: texts[text] });

  if (!collection) return yield* refuse(404, "gone");
  if (yield* currentPreview) return yield* refuse(403, "preview");
  if (Number(request.headers.get("Content-Length") ?? 0) > mostBytes)
    return yield* refuse(413, "tooLarge");
  if (!(yield* mayStillSend(collection.name))) return yield* refuse(429, "tooOften");
  const form = yield* Effect.option(Effect.tryPromise(() => request.formData()));
  if (form._tag === "None") return yield* refuse(400, "unreadable");
  const spam = yield* findSpam(request, form.value);
  if (spam) return yield* refuse(422, spam);

  const { [collection.name]: questions = [] } = yield* questionsOf({ forms: [collection.name] });
  return yield* submit(collection, questions, form.value).pipe(
    Effect.andThen(sent(sender, collection.name)),
    Effect.catchTag("Refusal", ({ problems = [], fields = [] }) => {
      const errors = problems.length
        ? [...Map.groupBy(problems, ({ field }) => field)].map(([field, all]) => ({
            field,
            label: all[0]?.label ?? "",
            message: all.map(({ words, message }) => words?.[speech] ?? message).join(" "),
          }))
        : // What they chose is gone in the meantime.
          fields.map((field) => ({
            field,
            label: labelOf(field, collection.definition.fields?.[field] ?? {}),
            message: texts.another,
          }));
      return notSent(sender, {
        status: 422,
        message: texts.check,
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
    yield* router.add("GET", "/pakshi/forms/:form", answer(showQuestions));
    yield* router.add("POST", "/pakshi/forms/:form", answer(receive));
  }),
);
