import { embedding } from "@repo/definition/hosting";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Account } from "./account.ts";
import { at, call, orNull } from "./client.ts";
import { CloudflareError } from "./errors.ts";

const permission = "AI Search: Edit";
const Metadata = Schema.Struct({ worker_domain: Schema.optionalKey(Schema.NullOr(Schema.String)) });
const ListedInstance = Schema.Struct({
  id: Schema.String,
  metadata: Schema.optionalKey(Schema.NullOr(Metadata)),
});
const Instance = Schema.Struct({
  ...ListedInstance.fields,
  public_endpoint_params: Schema.NullishOr(
    Schema.Struct({ enabled: Schema.optionalKey(Schema.Boolean) }),
  ),
});
const pageSize = 50;

export const listSearchInstances = Effect.gen(function* () {
  const { id } = yield* Account;
  const instances: (typeof ListedInstance.Type)[] = [];
  for (let page = 1; ; page++) {
    const found = yield* call({
      doing: "list the AI Search instances",
      permission,
      method: "GET",
      path: at`/accounts/${id}/ai-search/namespaces/default/instances`,
      query: { page: String(page), per_page: String(pageSize) },
      answer: Schema.Array(ListedInstance),
    });
    instances.push(...found);
    if (found.length < pageSize) return instances;
  }
});

export const findSearchInstances = (mark: string) =>
  Effect.map(listSearchInstances, (all) =>
    all.flatMap(({ id, metadata }) => (metadata?.worker_domain === mark ? [id] : [])),
  );

export const hasSearchInstance = Effect.fn("hasSearchInstance")(function* (
  name: string,
  mark: string,
) {
  const { id } = yield* Account;
  const doing = `check the AI Search instance ${name}`;
  const found = yield* orNull(
    call({
      doing,
      permission,
      method: "GET",
      path: at`/accounts/${id}/ai-search/namespaces/default/instances/${name}`,
      answer: Instance,
    }),
  );
  if (!found) return false;
  if (found.metadata?.worker_domain !== mark || found.public_endpoint_params?.enabled)
    return yield* new CloudflareError({
      doing,
      status: 409,
      codes: [],
      detail:
        "The instance belongs to another site or has a public endpoint. Pakshi needs its own private instance.",
    });
  return true;
});

export const createSearchInstance = Effect.fn("createSearchInstance")(function* (
  name: string,
  mark: string,
) {
  if (yield* hasSearchInstance(name, mark)) return;
  const { id } = yield* Account;
  yield* call({
    doing: `create the AI Search instance ${name}`,
    permission,
    method: "POST",
    path: at`/accounts/${id}/ai-search/namespaces/default/instances`,
    body: {
      id: name,
      metadata: { worker_domain: mark },
      embedding_model: embedding.model,
      index_method: { keyword: true, vector: true },
      custom_metadata: ["collection", "entry", "language"].map((field_name) => ({
        field_name,
        data_type: "text",
      })),
      cache: false,
      public_endpoint_params: { enabled: false },
      rewrite_query: false,
      reranking: false,
    },
    answer: Schema.Unknown,
  }).pipe(
    Effect.catchTag(
      "CloudflareError",
      Effect.fnUntraced(function* (error) {
        if (!(yield* hasSearchInstance(name, mark))) return yield* error;
      }),
    ),
  );
});

export const deleteSearchInstance = Effect.fn("deleteSearchInstance")(function* (name: string) {
  const { id } = yield* Account;
  yield* orNull(
    call({
      doing: `delete the AI Search instance ${name}`,
      permission,
      method: "DELETE",
      path: at`/accounts/${id}/ai-search/namespaces/default/instances/${name}`,
      answer: Schema.Unknown,
    }),
  );
});
