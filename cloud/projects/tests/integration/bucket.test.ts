import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import { expect, it } from "vitest";

import { bucketBindingLayer } from "../../src/account/bucket-binding.ts";
import { Bucket } from "../../src/account/bucket.ts";

const bytes = (text: string) => new TextEncoder().encode(text);
const ask = <A, E>(work: (bucket: Bucket["Service"]) => Effect.Effect<A, E>) =>
  Effect.runPromise(Effect.provide(Bucket.use(work), bucketBindingLayer(env.BUILDS)));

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

it("finds more files than R2 lists at once, and the folders of a folder", async () => {
  await Promise.all(
    Array.from({ length: 1001 }, (_, index) =>
      env.BUILDS.put(`projects/p${index % 3}/${index}`, "x"),
    ),
  );
  expect(await ask((bucket) => bucket.list("projects/"))).toHaveLength(1001);
  expect(await ask((bucket) => bucket.listFolders("projects/"))).toEqual(["p0", "p1", "p2"]);
});
