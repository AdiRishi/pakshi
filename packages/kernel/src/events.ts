import { type SiteDefinition } from "@repo/definition";
import { checkDefinition } from "@repo/definition/check";
import { checkTexts, type Said, textsOfVisitors } from "@repo/definition/texts";
import { handlerName, readEventHandler, ownerOf } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import { mostRounds, runHandler } from "@repo/module/host";
import {
  Call,
  Database,
  defineModule,
  doing,
  hash,
  Jobs,
  type Module,
  Refusal,
  type Schedule,
  Site,
  tellSoon,
} from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { webhooks, workflows } from "./calls/from-site.ts";
import { CantRunAgain } from "./jobs/cant-run-again.ts";
import { forStaff } from "./texts/staff/index.ts";

const readHandler = Schema.decodeUnknownSync(Schema.Struct({ handler: Schema.String }));

/** Whoever reads it may be somebody else than the person whom it was for. */
const toldToThem = (why: Said) => forStaff.said("job.refused", { why });

const schedulesOf = ({ timeZone, handlers }: SiteDefinition) =>
  handlers.jobs.map(({ name: listed, cron }): Schedule => {
    const { extension, name } = ownerOf(listed);
    return {
      name: `site.${listed}`,
      job: runHandler._tag,
      payload: { handler: handlerName("job", name, extension), input: {} },
      cron,
      timeZone,
    };
  });

const failed = Effect.fnUntraced(function* ({
  workflow,
  id,
  from,
  error,
  refusal,
}: InputOf<typeof workflows, "failed">) {
  const { extension, name } = ownerOf(workflow);
  const wasNotAllowed = ["not_allowed", "second_step"].includes(refusal?.code ?? "");
  yield* (yield* Jobs).giveUp(
    runHandler,
    { handler: handlerName("workflow", name, extension), input: { id, from } },
    {
      key: id,
      error,
      says: refusal && (wasNotAllowed ? toldToThem(refusal.says) : refusal.says),
      canRunAgain: !wasNotAllowed,
    },
  );
  yield* tellSoon;
});

/** No sender tries a message again for so long. */
const remembered = 30 * 24 * 3_600_000;

/** The job is saved together with the name of the message, so a message has one job or none. */
const received = Effect.fnUntraced(function* ({
  webhook,
  id,
  body,
  headers,
  wrong,
}: InputOf<typeof webhooks, "received">) {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const eventId = yield* hash(webhook, id);
  const payload = {
    handler: handlerName("webhook", webhook),
    input: { body, headers, eventId },
  };
  if (wrong !== null) {
    const reason = { key: eventId, error: wrong, says: wrong, canRunAgain: true };
    yield* (yield* Jobs).giveUp(runHandler, payload, reason);
    return yield* tellSoon;
  }
  yield* sql`DELETE FROM pakshi_webhook_messages WHERE at < ${now - remembered}`;
  const first = yield* sql`INSERT INTO pakshi_webhook_messages (id, at) VALUES (${eventId}, ${now})
    ON CONFLICT DO NOTHING RETURNING id`;
  if (!first.length) return;
  yield* yield* (yield* Jobs).save(runHandler, payload, { key: eventId });
});

/**
 * A handler with another name is another handler, also if somebody only found better words. The site
 * would say that it doesn't know this one, however often Pakshi asks.
 */
const refuseGone = Effect.fnUntraced(function* (handler: string) {
  const heard = readEventHandler(handler);
  if (!heard) return;
  const { events } = (yield* Call).release.definition.handlers;
  if (events.some(({ event, name }) => event === heard.event && name === heard.name)) return;
  return yield* Effect.die(
    new CantRunAgain({
      message: `The site has no handler "${heard.name}" for ${heard.event} any more.`,
      says: forStaff.said("job.goneHandler", { event: heard.event }),
    }),
  );
});

/** Each round would lead to another one, for ever. */
const refuseLoop = (handler: string) =>
  Effect.die(
    new CantRunAgain({
      message: `${handler} would run after ${mostRounds} handlers that led to each other. Look for one whose change sends the event that it hears.`,
      says: forStaff.said("job.loop"),
    }),
  );

export const siteModule: Module<Database | Jobs | Site> = {
  id: "site",
  migrations: [
    [
      /* What other services have sent, by a hash of their own name for it, so that the same message
         runs a single time. */
      `CREATE TABLE pakshi_webhook_messages (
        id TEXT PRIMARY KEY, at INTEGER NOT NULL) STRICT, WITHOUT ROWID`,
      `CREATE INDEX pakshi_webhook_messages_at ON pakshi_webhook_messages (at)`,
    ],
  ],
  operations: [
    ...defineModule(workflows, { migrations: [], handlers: { failed } }).operations,
    ...defineModule(webhooks, { migrations: [], handlers: { received } }).operations,
  ],
  // The site's own code, as jobs. A handler that fails runs again.
  work: [
    doing(
      runHandler,
      Effect.fnUntraced(function* ({ handler, input, rounds = 0 }) {
        yield* refuseGone(handler);
        if (rounds >= mostRounds) return yield* refuseLoop(handler);
        yield* Effect.orDie((yield* Site).run(handler, input));
      }),
    ),
  ],
  explainJob: (_, payload) => {
    const { handler } = readHandler(payload);
    // Such as "job:tidy". A handler of an event has a name in words.
    const name = readEventHandler(handler)?.name ?? handler.slice(handler.indexOf(":") + 1);
    return {
      needs: "settings.edit",
      title: forStaff.said("job.handler", { name }),
      advice: forStaff.said("job.siteAdvice"),
    };
  },
  /** The first of all modules, so the others can trust what a definition says. */
  prepare: (site) => {
    const problems = [...checkDefinition(site), ...checkTexts(site, textsOfVisitors())];
    return problems.length
      ? Effect.fail(new Refusal({ code: "invalid", message: problems.join("\n") }))
      : Effect.void;
  },
  schedules: schedulesOf,
};
