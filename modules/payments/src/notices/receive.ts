import { Call, Jobs, Limits, networkOf } from "@repo/runtime";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Schema from "effect/Schema";

import { Books } from "../books/books.ts";
import { isOurs } from "../books/names.ts";
import { actAt, compareJob } from "../jobs.ts";
import { NoticeForged, type Notice } from "../provider/index.ts";
import { Providers } from "../providers.ts";
import { isWatched } from "../rules/attempts.ts";

/** Real ones are a few kilobytes. */
const mostBytes = 256_000;
/** Anybody can send something that only mIPS can open, so only so many are kept. */
const mostWaiting = 500;
const mostTries = 10;

/** Real ones come from the provider's own network, one or two for each payment. */
const mayRead = Effect.fnUntraced(function* (provider: string) {
  const network = networkOf((yield* Call).visitor?.address ?? null);
  return yield* (yield* Limits).take([
    { name: ["notices", provider, network], most: 60, minutes: 1 },
    { name: ["notices", provider], most: 300, minutes: 1 },
  ]);
});

const answer = (status: number, text = "") => HttpServerResponse.text(text, { status });

/** `POST /pakshi/webhooks/<provider>`. A message is only a reason to look, so it changes nothing itself. */
export const noticeRoute = HttpRouter.add(
  "POST",
  "/pakshi/webhooks/:provider",
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.toWeb(yield* HttpServerRequest.HttpServerRequest);
    const name = new URL(request.url).pathname.split("/")[3] ?? "";
    const { payments } = (yield* Call).release.definition;
    if (!Object.values(payments?.currencies ?? {}).includes(name)) return answer(404, "Not found");
    const body = yield* Effect.promise(async () => request.text());
    if (body.length > mostBytes) return answer(413);
    const provider = yield* (yield* Providers).get(name);
    if (provider.asksToReadNotices && !(yield* mayRead(name))) return answer(429);
    const notice = yield* provider
      .readNotice({ headers: request.headers, body })
      .pipe(Effect.result);
    if (notice._tag === "Success") {
      if (notice.success) yield* lookBecause(notice.success);
      return answer(200, provider.thanks);
    }
    if (Schema.is(NoticeForged)(notice.failure)) return answer(400, "Wrong signature");
    return (yield* keep(name, request.headers, body)) ? answer(200, provider.thanks) : answer(503);
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.as(Effect.logError("A notice couldn't be read", cause), answer(500)),
    ),
  ),
);

/** Saves the job that asks the provider, so that the provider gets its answer at once. */
const lookBecause = Effect.fnUntraced(function* (notice: Notice) {
  const books = yield* Books;
  const { sql, batch } = books;
  if (notice.about === "payment") {
    const [attempt] = yield* books.attempts(sql`reference = ${notice.reference}`);
    if (attempt) yield* batch([yield* actAt("taken_back", attempt.id)]);
    return;
  }
  if (notice.about === "refund") {
    const [refund] = yield* books.refunds(sql`name = ${notice.id}`);
    if (refund)
      yield* batch([
        // A bank can send money back after the provider has called the refund done.
        ...(refund.state === "done"
          ? [books.update("payments_refunds", refund.id, { lookAt: books.now })]
          : []),
        yield* actAt("refund", refund.id),
      ]);
    return;
  }
  const attempt = yield* books.attempt(notice.id);
  if (attempt)
    yield* batch([
      // The provider can know more than Pakshi did when it gave this one up.
      ...(!isWatched(attempt) && attempt.state !== "paid"
        ? [books.update("payments_attempts", attempt.id, { state: "late", lookAt: books.now })]
        : []),
      yield* actAt("attempt", attempt.id),
    ]);
  // The database is older than this payment.
  else if (yield* isOurs(notice.id))
    yield* batch([yield* (yield* Jobs).save(compareJob, {}, { key: "soon" })]);
});

const keep = Effect.fnUntraced(function* (provider: string, headers: Headers, body: string) {
  const { sql, batch, now } = yield* Books;
  const [waiting] = yield* sql<{ count: number }>`SELECT count(*) AS count FROM payments_notices`;
  if ((waiting?.count ?? 0) >= mostWaiting) return false;
  const id = crypto.randomUUID();
  yield* batch([
    sql`INSERT INTO payments_notices (id, provider, headers, body, arrived_at)
      VALUES (${id}, ${provider}, ${JSON.stringify([...headers])}, ${body}, ${now})`,
    yield* actAt("notice", id, now + 60_000),
  ]);
  return true;
});

const Kept = Schema.Array(
  Schema.Struct({
    provider: Schema.String,
    headers: Schema.fromJsonString(Schema.Array(Schema.Tuple([Schema.String, Schema.String]))),
    body: Schema.String,
    tries: Schema.Int,
  }),
);
const readKept = Schema.decodeUnknownEffect(Kept);

/** Tries once more to open a message that the provider couldn't open before. */
export const readAgain = Effect.fnUntraced(function* (id: string) {
  const { sql, batch, now } = yield* Books;
  const [kept] = yield* Effect.orDie(
    readKept(yield* sql<object>`SELECT * FROM payments_notices WHERE id = ${id}`),
  );
  if (!kept) return;
  const provider = yield* (yield* Providers).get(kept.provider);
  const headers = new Headers(kept.headers.map(([name, value]): [string, string] => [name, value]));
  const notice = yield* provider.readNotice({ headers, body: kept.body }).pipe(Effect.result);
  if (notice._tag === "Success" && notice.success) yield* lookBecause(notice.success);
  const isDone =
    notice._tag === "Success" || Schema.is(NoticeForged)(notice.failure) || kept.tries >= mostTries;
  yield* isDone
    ? sql`DELETE FROM payments_notices WHERE id = ${id}`
    : batch([
        sql`UPDATE payments_notices SET tries = tries + 1 WHERE id = ${id}`,
        yield* actAt("notice", id, now + 2 ** kept.tries * 60_000),
      ]);
});
