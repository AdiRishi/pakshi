import type { makeRecords } from "@repo/records";
import type {
  DataConfig,
  InvokeStaff,
  RecordAction,
  RecordCard,
  StaffActor,
  StaffPage,
  WriteResult,
} from "@repo/records/types";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const strict = { onExcessProperty: "error" } as const;
const decodeId = Schema.decodeEffect(Schema.StringFromUriComponent);
const decodeQuery = Schema.decodeUnknownEffect(
  Schema.Struct({
    locale: Schema.NonEmptyString,
    cursor: Schema.optionalKey(Schema.NonEmptyString),
  }),
  strict,
);
const action = Schema.Struct({
  id: Schema.NonEmptyString,
  version: Schema.NonEmptyString,
  value: Schema.NonEmptyString,
}) satisfies Schema.Codec<RecordAction>;
const decodeAction = Schema.decodeEffect(Schema.fromJsonString(action), strict);

const rejected = Schema.Struct({ status: Schema.Literals(["forbidden", "invalid", "conflict"]) });
const card = Schema.Struct({
  id: Schema.NonEmptyString,
  title: Schema.NonEmptyString,
  description: Schema.String,
  choices: Schema.Array(
    Schema.Struct({ label: Schema.NonEmptyString, value: Schema.NonEmptyString }),
  ),
}) satisfies Schema.Codec<RecordCard>;
export const StaffListDecision = Schema.Union([
  rejected,
  Schema.Struct({ status: Schema.Literal("allowed"), cards: Schema.Array(card) }),
]);
const decodeList = Schema.decodeUnknownEffect(StaffListDecision);
const decodeUpdate = Schema.decodeUnknownEffect(
  Schema.Union([
    rejected,
    Schema.Struct({
      status: Schema.Literal("update"),
      changes: Schema.Record(
        Schema.String,
        Schema.Union([Schema.String, Schema.Finite, Schema.Array(Schema.String)]),
      ),
    }),
  ]),
);

const statuses = { saved: 204, invalid: 400, forbidden: 403, missing: 404, conflict: 409 };

function result(status: WriteResult["status"]) {
  return new Response(null, { status: statuses[status] });
}

interface RecordsRequest {
  request: Request;
  config: DataConfig;
  records: ReturnType<typeof makeRecords>;
  actor: StaffActor;
  invoke: InvokeStaff | undefined;
}

export const routeRecords = Effect.fnUntraced(function* ({
  request,
  config,
  records,
  actor,
  invoke,
}: RecordsRequest) {
  const { pathname, searchParams } = new URL(request.url);
  if (pathname === "/records" && request.method === "GET") {
    return Response.json(
      Object.entries(config.collections).map(([id, { label }]) => ({ id, label })),
    );
  }
  const [, , name, extra] = pathname.split("/");
  if (!name || extra !== undefined || !invoke) return result("missing");
  const collection = yield* decodeId(name);
  if (!Object.hasOwn(config.collections, collection)) return result("missing");

  if (request.method === "GET") {
    const { locale, cursor } = yield* decodeQuery(Object.fromEntries(searchParams));
    const page = yield* Effect.promise(() => records.list(collection, null, cursor));
    if (!page) return result("invalid");
    const versions = new Map(page.items.map(({ id, version }) => [id, version]));
    const decision = yield* decodeList(
      yield* Effect.promise(() =>
        invoke({ collection, actor, operation: "list", records: page.items, locale }),
      ),
    );
    if (decision.status !== "allowed") return result(decision.status);
    const items = [];
    for (const card of decision.cards) {
      const version = versions.get(card.id);
      if (version === undefined) return result("invalid");
      versions.delete(card.id);
      items.push({ ...card, version });
    }
    return Response.json({ items, nextCursor: page.nextCursor } satisfies StaffPage);
  }

  if (request.method !== "POST") return result("missing");
  const { id, version, value } = yield* decodeAction(yield* Effect.promise(() => request.text()));
  const record = yield* Effect.promise(() => records.get(collection, id));
  if (!record) return result("missing");
  if (record.version !== version) return result("conflict");
  const decision = yield* decodeUpdate(
    yield* Effect.promise(() => invoke({ collection, actor, operation: "apply", record, value })),
  );
  if (decision.status !== "update") return result(decision.status);
  const write = yield* Effect.promise(() =>
    records.update(collection, id, version, decision.changes),
  );
  return result(write.status);
});
