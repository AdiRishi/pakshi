import type { Change, OwnEvent } from "@repo/data/contract";
import { refuseToRun, type ValueObject } from "@repo/module/site";

import type { DescribeEvent } from "../handlers/emit.ts";
import { collectionOf, type Scope } from "../scope.ts";
import { changesOf, type Condition, type GivenId, type UpdateTarget } from "./changes.ts";

export interface BatchOptions {
  readonly ifAccountsActive?: readonly { readonly id: string; readonly verifiedEmail?: string }[];
}

/** Collects what the callback writes and sends it as one call, which saves all of it or nothing. */
export async function runBatch<Result>(
  scope: Scope,
  names: readonly string[],
  describeEvent: DescribeEvent,
  write: (
    data: BatchData,
    more: { readonly emit: (...event: Parameters<DescribeEvent>) => void },
  ) => Result,
  { ifAccountsActive }: BatchOptions = {},
) {
  const changes: Change[] = [];
  const files: File[] = [];
  const events: OwnEvent[] = [];
  const data = Object.fromEntries(
    names.map((name) => [name, batchCollection(scope, name, changes, files)]),
  );
  const emit = (...event: Parameters<DescribeEvent>) => void events.push(describeEvent(...event));
  const result = write(data, { emit });
  if (result instanceof Promise) refuseToRun("asyncBatch");
  if (changes.length || events.length || ifAccountsActive)
    await scope.ask(
      "data.write",
      {
        changes,
        ...(events.length > 0 && { events }),
        ...(ifAccountsActive && { ifAccountsActive }),
      },
      files,
    );
  return result;
}

interface BatchData {
  readonly [collection: string]: ReturnType<typeof batchCollection>;
}

function batchCollection(scope: Scope, name: string, changes: Change[], files: File[]) {
  const { made } = collectionOf(scope, name);
  if (made === "content" || made === "single") return contentInBatch;
  const prepare = changesOf(scope, name);
  return {
    create(values: ValueObject, options?: GivenId) {
      const change = prepare.create(values, options, files);
      changes.push(change);
      return change.id;
    },
    update(target: UpdateTarget, values: ValueObject, options?: Condition) {
      changes.push(prepare.update(target, values, options, files));
    },
    upsert(key: ValueObject, values: ValueObject) {
      changes.push(prepare.upsert(key, values, files));
    },
    delete(id: string, options?: Parameters<typeof prepare.delete>[1]) {
      changes.push(prepare.delete(id, options));
    },
  };
}

const contentInBatch = {
  create: () => refuseToRun("changeContent"),
  update: () => refuseToRun("changeContent"),
  upsert: () => refuseToRun("changeContent"),
  delete: () => refuseToRun("changeContent"),
};
