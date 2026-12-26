import { embedding } from "@repo/definition/hosting";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Account } from "./account.ts";
import { at, call, ensure, orNull } from "./client.ts";

const permission = "Vectorize: Edit";
const Index = Schema.Struct({
  name: Schema.String,
  description: Schema.optionalKey(Schema.String),
});

/** All indexes of the account. Cloudflare gives them in one answer. */
export const listVectors = Effect.gen(function* () {
  const { id } = yield* Account;
  return yield* call({
    doing: "list the search indexes",
    permission,
    method: "GET",
    path: at`/accounts/${id}/vectorize/v2/indexes`,
    answer: Schema.Array(Index),
  });
});

/** The indexes with this mark in their description, also those of models that were used before. */
export const findVectors = (mark: string) =>
  Effect.map(listVectors, (all) =>
    all.flatMap(({ name, description }) => (description === mark ? [name] : [])),
  );

/** Whether there is an index with this name and this mark. */
export const hasVectors = Effect.fn("hasVectors")(function* (name: string, mark: string) {
  const { id } = yield* Account;
  const found = yield* orNull(
    call({
      doing: `look for the search index ${name}`,
      permission,
      method: "GET",
      path: at`/accounts/${id}/vectorize/v2/indexes/${name}`,
      answer: Index,
    }),
  );
  return found?.description === mark;
});

/** What a search leaves out or looks in. */
const filters = ["collection", "entry"];

/**
 * Makes an index, or finishes one. Without its filters it would find nothing in some collections,
 * and Cloudflare adds a filter only to what is saved after it.
 */
export const createVectors = Effect.fn("createVectors")(function* (name: string, mark: string) {
  const { id } = yield* Account;
  const indexes = at`/accounts/${id}/vectorize/v2/indexes`;
  const doing = `create the search index ${name}`;
  const { dimensions } = embedding;
  if (!(yield* hasVectors(name, mark)))
    yield* ensure(
      call({
        doing,
        permission,
        method: "POST",
        path: indexes,
        body: { name, description: mark, config: { dimensions, metric: "cosine" } },
        answer: Schema.Unknown,
      }),
      Effect.map(hasVectors(name, mark), (isThere) => (isThere ? name : null)),
      3002,
    );
  const { metadataIndexes } = yield* call({
    doing,
    permission,
    method: "GET",
    path: at`${indexes}/${name}/metadata_index/list`,
    answer: Schema.Struct({
      metadataIndexes: Schema.Array(Schema.Struct({ propertyName: Schema.String })),
    }),
  });
  const there = metadataIndexes.map(({ propertyName }) => propertyName);
  yield* Effect.forEach(
    filters.filter((filter) => !there.includes(filter)),
    (propertyName) =>
      // Cloudflare lists a new one only after some seconds.
      ensure(
        call({
          doing,
          permission,
          method: "POST",
          path: at`${indexes}/${name}/metadata_index/create`,
          body: { propertyName, indexType: "string" },
          answer: Schema.Unknown,
        }),
        Effect.succeed(true),
        40004,
      ),
    { discard: true },
  );
});

export const deleteVectors = Effect.fn("deleteVectors")(function* (name: string) {
  const { id } = yield* Account;
  yield* orNull(
    call({
      doing: `delete the search index ${name}`,
      permission,
      method: "DELETE",
      path: at`/accounts/${id}/vectorize/v2/indexes/${name}`,
      answer: Schema.Unknown,
    }),
  );
});
