import { InvalidDraftCursor, type makeContent } from "@pakshi/content-runtime";
import {
  Decision,
  DraftQuery,
  Restore,
  Schedule,
  Write,
  type ContentConfig,
  type PreviewGrant,
} from "@repo/content-contract";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const decodeId = Schema.decodeEffect(Schema.StringFromUriComponent);
const strict = { onExcessProperty: "error" } as const;
const decodeQuery = Schema.decodeUnknownEffect(DraftQuery, strict);
const decodeWrite = Schema.decodeEffect(Schema.fromJsonString(Write), strict);
const decodeDecision = Schema.decodeEffect(Schema.fromJsonString(Decision), strict);
const decodeRestore = Schema.decodeEffect(Schema.fromJsonString(Restore), strict);
const decodeSchedule = Schema.decodeEffect(Schema.fromJsonString(Schedule), strict);

const invalid = () => new Response("Invalid request", { status: 400 });
const notFound = () => new Response("Not found", { status: 404 });

interface ContentRequest {
  request: Request;
  config: ContentConfig;
  content: ReturnType<typeof makeContent>;
  actor: string;
  siteOrigin: string | undefined;
}

export const routeContent = Effect.fnUntraced(function* ({
  request,
  config,
  content,
  actor,
  siteOrigin,
}: ContentRequest) {
  const { pathname, searchParams } = new URL(request.url);
  const [, , name, target, action, extra] = pathname.split("/");
  if (!name || extra !== undefined) return notFound();
  const collection = yield* decodeId(name);
  const definition = config.collections[collection];
  if (!definition || !Object.hasOwn(config.collections, collection)) return notFound();

  if (request.method === "GET") {
    const query = yield* decodeQuery(Object.fromEntries(searchParams));
    if (!config.locales.includes(query.locale)) return invalid();
    if (target === undefined) {
      const page = yield* Effect.tryPromise({
        try: () => content.drafts(collection, query),
        catch(error) {
          if (error instanceof InvalidDraftCursor) return error;
          throw error;
        },
      });
      return Response.json(page);
    }
    if (!target || query.q !== undefined || query.cursor !== undefined) return invalid();
    const id = yield* decodeId(target);
    if (action === "history") {
      return Response.json(
        yield* Effect.promise(() => content.history(collection, id, query.locale)),
      );
    }
    if (action !== undefined) return notFound();
    return Response.json(yield* Effect.promise(() => content.draft(collection, id, query.locale)));
  }

  if (request.method !== "POST") return notFound();
  // A tab can refetch the new draft version while still showing the old fields.
  const shown = searchParams.getAll("field");
  const expected = Object.keys(definition.fields);
  if (shown.length !== expected.length || !expected.every((field) => shown.includes(field))) {
    return new Response("The collection fields changed. Reload Studio.", { status: 412 });
  }
  const body = yield* Effect.promise(() => request.text());
  if (target === undefined) {
    const input = yield* decodeWrite(body);
    if (!config.locales.includes(input.locale)) return invalid();
    return Response.json(yield* Effect.promise(() => content.save(collection, input, actor)));
  }

  const id = yield* decodeId(target);
  function matches(input: Decision) {
    return id === input.id && config.locales.includes(input.locale);
  }
  if (action === "restore") {
    const input = yield* decodeRestore(body);
    if (!matches(input)) return invalid();
    return Response.json(yield* Effect.promise(() => content.restore(collection, input, actor)));
  }
  if (action === "schedule") {
    const input = yield* decodeSchedule(body);
    if (!matches(input)) return invalid();
    return Response.json(yield* Effect.promise(() => content.schedule(collection, input, actor)));
  }
  if (action !== "publish" && action !== "withdraw" && action !== "cancel" && action !== "preview")
    return notFound();
  const input = yield* decodeDecision(body);
  if (!matches(input)) return invalid();
  if (action === "preview") {
    if (!siteOrigin) return new Response("Preview unavailable", { status: 503 });
    const grant = yield* Effect.promise(() => content.issuePreview(collection, input));
    if (!grant) return new Response("Draft changed", { status: 409 });
    const url = new URL("/__pakshi/preview", siteOrigin).href;
    return Response.json({ ...grant, url } satisfies PreviewGrant);
  }
  return Response.json(yield* Effect.promise(() => content[action](collection, input, actor)));
});
