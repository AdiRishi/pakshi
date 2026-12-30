import {
  createNamespaceInstance,
  deleteNamespaceInstance,
  getNamespaceInstance,
  listNamespaceInstances,
} from "@distilled.cloud/cloudflare/unstable/ai_search";
import { embedding } from "@repo/definition/hosting";
import * as Provider from "alchemy/Provider";
import { Resource } from "alchemy/Resource";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Account } from "./account.ts";
import { call, orNull } from "./client.ts";
import { CloudflareError } from "./errors.ts";
import { provision, removeResource } from "./provision.ts";

const permission = "AI Search: Edit";
const namespace = "default";
const Metadata = Schema.Struct({
  worker_domain: Schema.optionalKey(Schema.NullOr(Schema.String)),
}).pipe(Schema.encodeKeys({ worker_domain: "workerDomain" }));
const ListedInstance = Schema.Struct({
  id: Schema.String,
  metadata: Schema.optionalKey(Schema.NullOr(Metadata)),
});
const Instance = Schema.Struct({
  ...ListedInstance.fields,
  publicEndpointParams: Schema.NullishOr(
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
      operation: Effect.map(
        listNamespaceInstances({ accountId: id, namespace, page, perPage: pageSize }),
        (response) => response.result,
      ),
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

type Purpose = "use" | "delete";

export const hasSearchInstance = Effect.fn("hasSearchInstance")(function* (
  name: string,
  mark: string,
  purpose: Purpose = "use",
) {
  const { id } = yield* Account;
  const doing = `check the AI Search instance ${name}`;
  const found = yield* orNull(
    call({
      doing,
      permission,
      operation: getNamespaceInstance({ accountId: id, namespace, id: name }),
      answer: Instance,
    }),
  );
  if (!found) return false;
  const conflict = (detail: string) =>
    new CloudflareError({ doing, status: 409, codes: [], detail });
  if (found.metadata?.worker_domain !== mark)
    return yield* conflict("The instance belongs to another site.");
  if (purpose === "use" && found.publicEndpointParams?.enabled)
    return yield* conflict("The instance has a public endpoint. Pakshi needs a private instance.");
  return true;
});

// Cloudflare's SearchInstance provider doesn't expose the ownership mark.
type Index = Resource<"Pakshi.Search", { name: string; mark: string }, { name: string }>;
const Index = Resource<Index>("Pakshi.Search");
const provider = (purpose: Purpose) =>
  Provider.succeed(Index, {
    read: Effect.fnUntraced(function* ({ olds: { name, mark } }) {
      return (yield* hasSearchInstance(name, mark, purpose)) ? { name } : undefined;
    }),
    reconcile: Effect.fnUntraced(function* ({ news: { name, mark } }) {
      const { id } = yield* Account;
      yield* call({
        doing: `create the AI Search instance ${name}`,
        permission,
        operation: createNamespaceInstance({
          accountId: id,
          namespace,
          id: name,
          metadata: { workerDomain: mark },
          embeddingModel: embedding.model,
          indexMethod: { keyword: true, vector: true },
          customMetadata: ["collection", "entry", "language"].map((fieldName) => ({
            fieldName,
            dataType: "text",
          })),
          cache: false,
          publicEndpointParams: { enabled: false },
          rewriteQuery: false,
          reranking: false,
        }),
        answer: Schema.Unknown,
      }).pipe(
        Effect.catchTag(
          "CloudflareError",
          Effect.fnUntraced(function* (error) {
            if (!(yield* hasSearchInstance(name, mark))) return yield* error;
          }),
        ),
      );
      return { name };
    }),

    delete: Effect.fnUntraced(function* ({ output: { name } }) {
      const { id } = yield* Account;
      yield* orNull(
        call({
          doing: `delete the AI Search instance ${name}`,
          permission,
          operation: deleteNamespaceInstance({ accountId: id, namespace, id: name }),
          answer: Schema.Unknown,
        }),
      );
    }),
  });

export const createSearchInstance = (name: string, mark: string) =>
  Effect.asVoid(
    provision({
      doing: `create the AI Search instance ${name}`,
      resource: Index("Search", { name, mark }),
      provider: provider("use"),
    }),
  );

export const deleteSearchInstance = (name: string, mark: string) =>
  removeResource({
    doing: `delete the AI Search instance ${name}`,
    resource: Index("Search", { name, mark }),
    provider: provider("delete"),
  });
