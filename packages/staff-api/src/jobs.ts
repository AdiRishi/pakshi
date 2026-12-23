import { Schedule, type makeJobs } from "@repo/jobs";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const id = Schema.String.check(Schema.isPattern(/^[0-9A-F]{32}$/u));
const decodeId = Schema.decodeUnknownEffect(id);
const decodeQuery = Schema.decodeUnknownEffect(
  Schema.Struct({
    status: Schema.optionalKey(Schema.Literals(["pending", "failed", "sent", "paused"])),
    before: Schema.optionalKey(id),
  }),
  { onExcessProperty: "error" },
);
const decodeTrigger = Schema.decodeEffect(
  Schema.fromJsonString(
    Schema.Struct({
      name: Schedule.fields.name,
      key: Schema.NonEmptyString.check(Schema.isTrimmed(), Schema.isMaxLength(256)),
    }),
  ),
  { onExcessProperty: "error" },
);

export const routeJobs = Effect.fnUntraced(function* (
  request: Request,
  jobs: ReturnType<typeof makeJobs>,
  actor: string,
) {
  const { pathname, searchParams } = new URL(request.url);
  if (pathname === "/jobs" && request.method === "GET") {
    const query = yield* decodeQuery(Object.fromEntries(searchParams));
    return Response.json(yield* jobs.report(query));
  }
  if (request.method === "POST") {
    if (pathname === "/jobs/trigger") {
      const { name, key } = yield* decodeTrigger(yield* Effect.promise(() => request.text()));
      const triggered = yield* jobs.trigger(name, key);
      if (triggered) yield* jobs.drain();
      return Response.json({ triggered });
    }
    const retry = /^\/jobs\/([^/]+)\/retry$/u.exec(pathname);
    if (retry) {
      const retried = yield* jobs.retry(yield* decodeId(retry[1]), actor);
      if (retried) yield* jobs.drain();
      return Response.json({ retried });
    }
  }
  return new Response(null, { status: 404 });
});
