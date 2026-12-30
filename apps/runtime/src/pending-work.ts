import { eventHandlerName, handlerName } from "@repo/definition/wire";
import { runHandler, sendJob } from "@repo/module/host";
import { Call, Database, Refusal, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { installed } from "./modules.ts";

const readWork = rowsOf(
  Schema.Struct({
    name: Schema.String,
    payload_version: Schema.String,
    handler: Schema.NullOr(Schema.String),
  }),
);

// A site job's outer payload stays the same when a build removes the handler inside it.
export const checkPendingWork = Effect.gen(function* () {
  const { sql } = yield* Database;
  const { canRun } = yield* installed;
  const { release } = yield* Call;
  const { handlers, webhooks } = release.definition;
  const available = new Set([
    ...handlers.events.map(eventHandlerName),
    ...handlers.jobs.map(({ name }) => handlerName("job", name)),
    ...handlers.workflows.map(({ name }) => handlerName("workflow", name)),
    ...(handlers.webhooks ?? []).map((name) => handlerName("webhook", name)),
    ...Object.keys(webhooks ?? {}).map((name) => handlerName("provider", `webhooks.${name}`)),
  ]);
  // activateRelease wakes blocked jobs up to and including this release.
  const work = yield* readWork(sql`SELECT DISTINCT name, payload_version,
    CASE name
      WHEN ${runHandler._tag} THEN payload ->> 'handler'
      WHEN ${sendJob._tag} THEN ${handlerName("provider", "webhooks.")} || (payload ->> 'webhook')
    END AS handler FROM pakshi_jobs
    WHERE (state <> 'blocked_release' OR release <= ${release.number})
    AND (name <> ${sendJob._tag} OR EXISTS (
      SELECT 1 FROM pakshi_outgoing WHERE id = (payload ->> 'id') AND state = 'waiting'
    ))`);
  for (const { name, payload_version, handler } of work) {
    if (canRun(name, payload_version) && (handler === null || available.has(handler))) continue;
    return yield* new Refusal({
      code: "condition",
      message: `This release cannot run unfinished work for "${handler ?? name}".`,
      fix: "Let the current release finish that work before trying again, or deploy a version with a compatible handler.",
    });
  }
});
