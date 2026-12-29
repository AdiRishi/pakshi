import { Call, Limits, networkOf, rowsOf, transaction, log } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Schema from "effect/Schema";

import { Books } from "../books/books.ts";
import { names } from "../books/names.ts";
import type { Attempt, Refund } from "../books/rows.ts";
import {
  compareSoon,
  doAt,
  noticeJob,
  scheduleJob,
  sendRefundJob,
  settleJob,
  takenBackJob,
} from "../jobs.ts";
import type { PaymentsServices } from "../module.ts";
import { NoticeForged, type Notice } from "../provider/index.ts";
import { Providers } from "../providers.ts";
import { verifyReturnNow } from "../refunding/outcome.ts";
import { findWebhook } from "./webhooks.ts";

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

const receive = Effect.gen(function* () {
  const request = yield* HttpServerRequest.toWeb(yield* HttpServerRequest.HttpServerRequest);
  const name = (yield* HttpRouter.params)["provider"] ?? "";
  const { payments } = (yield* Call).release.definition;
  if (!Object.values(payments?.currencies ?? {}).includes(name)) return answer(404, "Not found");
  const body = yield* Effect.promise(async () => request.text());
  if (body.length > mostBytes) return answer(413);
  const provider = yield* (yield* Providers).get(name);
  if (provider.asksToReadNotices && !(yield* mayRead(name))) return answer(429);
  const notice = yield* provider
    .readNotice({ headers: request.headers, body }, yield* findWebhook(name, provider))
    .pipe(Effect.result);
  if (notice._tag === "Success") {
    if (notice.success) yield* lookBecause(name, provider.account, notice.success);
    return answer(200, provider.thanks);
  }
  if (Schema.is(NoticeForged)(notice.failure)) return answer(400, "Wrong signature");
  return (yield* keep(name, request.headers, body)) ? answer(200, provider.thanks) : answer(503);
}).pipe(
  Effect.catchCause((cause) =>
    Effect.as(log.error("A notice couldn't be read", cause), answer(500)),
  ),
);

/** `POST /pakshi/webhooks/<provider>`. A message is only a reason to look, so it changes nothing itself. */
export const noticeRoute = HttpRouter.use(
  Effect.fnUntraced(function* (router) {
    const services = yield* Effect.context<PaymentsServices>();
    yield* router.add(
      "POST",
      "/pakshi/webhooks/:provider",
      receive.pipe(Effect.provideContext(services)),
    );
  }),
);

/** Saves the job that asks the provider, so that the provider gets its answer at once. */
const lookBecause = Effect.fnUntraced(function* (
  provider: string,
  account: string,
  notice: Notice,
) {
  const { sql, attempts, refunds } = yield* Books;
  const [attempt] = yield* attempts.find(
    "id" in notice
      ? sql`id = ${notice.id}`
      : sql`provider = ${provider} AND account = ${account}
          AND (reference = ${notice.reference} OR theirs = ${notice.reference})`,
  );
  if (attempt) return yield* lookAtMoney(attempt);
  if ("reference" in notice) return;
  const plan = yield* (yield* Books).subscriptions.one(notice.id);
  if (plan?.provider === provider && plan.scheduleCheck !== null)
    return yield* doAt(scheduleJob, plan.id);
  const [refund] = yield* refunds.find(sql`name = ${notice.id}`);
  if (refund) return yield* lookAtRefund(refund);
  // The database is older than this.
  if ((yield* names).isOurs(notice.id)) yield* compareSoon;
}, transaction);

/** Money that is there can only go back. A company can say so with the same message as before. */
const lookAtMoney = Effect.fnUntraced(function* ({ id, state }: Attempt) {
  const { sql, attempts, refunds } = yield* Books;
  if (state !== "paid") {
    // The provider can know more than Pakshi did when it gave this one up.
    if (state === "failed")
      yield* attempts.update(id, { state: "late", lookAt: yield* Clock.currentTimeMillis });
    return yield* doAt(settleJob, id);
  }
  // One that failed waits for its next try, which a notice must not bring forward.
  const sent = yield* refunds.find(sql`attempt_id = ${id}
    AND kind IN ('asked', 'undelivered') AND state IN ('processing', 'done')`);
  for (const refund of sent) yield* lookAtRefund(refund);
  yield* doAt(takenBackJob, id);
});

const lookAtRefund = Effect.fnUntraced(function* (refund: Refund) {
  const { refunds } = yield* Books;
  const { id, state, countsAt, lookAt } = refund;
  // A bank can send money back after the provider has called the refund done. One that something
  // from outside stands for is over.
  if (state === "done") {
    if (countsAt === null) return;
    yield* refunds.update(id, verifyReturnNow(yield* Clock.currentTimeMillis));
  } else if (lookAt === null && (yield* refunds.restored(refund)))
    yield* refunds.update(id, { lookAt: yield* Clock.currentTimeMillis });
  yield* doAt(sendRefundJob, id);
});

const readCount = rowsOf(Schema.Struct({ count: Schema.Int }));

const keep = Effect.fnUntraced(function* (provider: string, headers: Headers, body: string) {
  const { sql } = yield* Books;
  const now = yield* Clock.currentTimeMillis;
  const [waiting] = yield* readCount(sql`SELECT count(*) AS count FROM payments_notices`);
  if ((waiting?.count ?? 0) >= mostWaiting) return false;
  const id = crypto.randomUUID();
  yield* sql`INSERT INTO payments_notices (id, provider, headers, body, arrived_at)
    VALUES (${id}, ${provider}, ${JSON.stringify([...headers])}, ${body}, ${now})`;
  yield* doAt(noticeJob, id, now + 60_000);
  return true;
}, transaction);

const readKept = rowsOf(
  Schema.Struct({
    provider: Schema.String,
    headers: Schema.fromJsonString(Schema.Array(Schema.Tuple([Schema.String, Schema.String]))),
    body: Schema.String,
    tries: Schema.Int,
  }),
);

/** Tries once more to open a message that the provider couldn't open before. */
export const readAgain = Effect.fnUntraced(function* (id: string) {
  const { sql } = yield* Books;
  const [kept] = yield* readKept(sql`SELECT * FROM payments_notices WHERE id = ${id}`);
  if (!kept) return;
  const provider = yield* (yield* Providers).get(kept.provider);
  const headers = new Headers(kept.headers.map(([name, value]): [string, string] => [name, value]));
  const notice = yield* provider
    .readNotice({ headers, body: kept.body }, yield* findWebhook(kept.provider, provider))
    .pipe(Effect.result);
  if (notice._tag === "Success" && notice.success)
    yield* lookBecause(kept.provider, provider.account, notice.success);
  const isDone =
    notice._tag === "Success" || Schema.is(NoticeForged)(notice.failure) || kept.tries >= mostTries;
  if (isDone) return yield* sql`DELETE FROM payments_notices WHERE id = ${id}`;
  yield* transaction(tryLater(id, kept.tries));
}, Effect.asVoid);

const tryLater = Effect.fnUntraced(function* (id: string, tries: number) {
  const { sql } = yield* Books;
  yield* sql`UPDATE payments_notices SET tries = tries + 1 WHERE id = ${id}`;
  yield* doAt(noticeJob, id, (yield* Clock.currentTimeMillis) + 2 ** tries * 60_000);
});
