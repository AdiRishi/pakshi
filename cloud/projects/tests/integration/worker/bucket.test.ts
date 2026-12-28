import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import { expect, it } from "vitest";

import { bucketBindingLayer, type BuildsBucket } from "../../../src/account/bucket-binding.ts";
import { Bucket } from "../../../src/account/bucket.ts";

const bytes = (text: string) => new TextEncoder().encode(text);
const ask = <A, E>(
  work: (bucket: Bucket["Service"]) => Effect.Effect<A, E>,
  builds: BuildsBucket = env.BUILDS,
) => Effect.runPromise(Effect.provide(Bucket.use(work), bucketBindingLayer(builds)));

it("lets only one of several writers have a file, new or read before", async () => {
  // An etag is a hash of the content, so each writer needs something of its own, as a lease has.
  const race = async (etag: string | null, writers: readonly string[]) => {
    const won = await Promise.all(
      writers.map((one) => ask((bucket) => bucket.replace("lease", bytes(one), etag))),
    );
    const found = await ask((bucket) => bucket.read("lease"));
    expect(won.filter(Boolean)).toHaveLength(1);
    expect(new TextDecoder().decode(found?.bytes)).toBe(writers[won.indexOf(true)]);
    return found?.etag ?? "";
  };
  const first = await race(null, ["a", "b", "c", "d"]);
  await race(first, ["e", "f", "g", "h"]);
  expect(await ask((bucket) => bucket.replace("lease", bytes("late"), first))).toBe(false);
});

it("lists every file and folder across R2 pages", async () => {
  const keys = ["a/one", "a/two", "b/three", "c/four"];
  await Promise.all(keys.map((key) => env.BUILDS.put(`projects/${key}`, "x")));
  const paged: BuildsBucket = {
    get: (key) => env.BUILDS.get(key),
    put: (key, body, options) => env.BUILDS.put(key, body, options),
    delete: (key) => env.BUILDS.delete(key),
    list: (options) => env.BUILDS.list({ ...options, limit: 2 }),
  };
  const files = await ask((bucket) => bucket.list("projects/"), paged);
  expect(files.map(({ key }) => key)).toEqual(keys);
  expect(await ask((bucket) => bucket.listFolders("projects/"), paged)).toEqual(["a", "b", "c"]);
});
