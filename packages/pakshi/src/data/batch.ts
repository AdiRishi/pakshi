import type { Change } from "@repo/data/contract";

import { advice, refuseToRun } from "../advice.ts";
import { collectionOf, type Scope } from "../scope.ts";
import type { DataInput } from "./calls.ts";
import { changesOf, type Condition } from "./changes.ts";
import { requireOwner } from "./client.ts";
import type { ValueObject } from "./value.ts";

/** Collects what the callback writes and sends it as one call, which saves all of it or nothing. */
export async function runBatch<Result>(
  scope: Scope,
  names: readonly string[],
  write: (data: BatchData) => Result,
) {
  const changes: Change[] = [];
  const files: File[] = [];
  const data = Object.fromEntries(
    names.map((name) => [name, batchCollection(scope, name, changes, files)]),
  );
  const result = write(data);
  if (result instanceof Promise) throw new Error(advice.asyncBatch);
  if (changes.length)
    await scope.ask<object>("data.write", { changes } satisfies DataInput<"data.write">, files);
  return result;
}

interface BatchData {
  readonly [collection: string]: ReturnType<typeof batchCollection>;
}

function batchCollection(scope: Scope, name: string, changes: Change[], files: File[]) {
  const writes = (mine: boolean) => {
    const prepare = changesOf(scope, name, mine);
    return {
      create(values: ValueObject) {
        const change = prepare.create(values, files);
        changes.push(change);
        return change.id;
      },
      update(id: string, values: ValueObject, options?: Condition) {
        changes.push(prepare.update(id, values, options, files));
      },
      upsert(key: ValueObject, values: ValueObject) {
        changes.push(prepare.upsert(key, values, files));
      },
      delete(id: string, options?: Parameters<typeof prepare.delete>[1]) {
        changes.push(prepare.delete(id, options));
      },
    };
  };
  const { made, owned } = collectionOf(scope, name);
  if (made === "content" || made === "single") return contentInBatch;
  return {
    ...writes(false),
    get mine() {
      if (!owned) return refuseToRun("notOwned");
      requireOwner(name);
      return writes(true);
    },
  };
}

const contentInBatch = {
  create: () => refuseToRun("changeContent"),
  update: () => refuseToRun("changeContent"),
  upsert: () => refuseToRun("changeContent"),
  delete: () => refuseToRun("changeContent"),
};
