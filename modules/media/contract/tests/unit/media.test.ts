import assert from "node:assert/strict";
import { test } from "node:test";

import { MediaQuery, MediaUpdate, MediaUpload, MediaSize } from "@repo/media-contract";
import * as Schema from "effect/Schema";

const version = "4574ce25-9902-4656-a2fd-92f72f191b85";

await test("moving an image to the root keeps the root filter distinct from all folders", () => {
  const read = Schema.decodeUnknownSync(MediaQuery);
  assert.deepEqual(read({ folder: "" }), { folder: "" });
  assert.deepEqual(read({}), {});
  const update = Schema.is(MediaUpdate);
  const asset = { id: version, version, alt: "A misty harbour", archived: false };
  assert.ok(update({ ...asset, folder: "" }));
  assert.ok(update({ ...asset, folder: "Walks/Île aux Cerfs" }));
  assert.ok(!update({ ...asset, folder: "Walks/../Private" }));
  assert.ok(!update({ ...asset, folder: "Walks//Harbour" }));
});

await test("upload rejects ambiguous original filenames and oversized generated files", () => {
  const valid = Schema.is(MediaUpload);
  const input = {
    original: new File(["photo"], "Harbour.png"),
    small: new File(["preview"], "small.webp"),
    folder: "Walks",
    alt: "",
  };
  assert.ok(valid(input));
  assert.ok(!valid({ ...input, original: new File(["photo"], "../Harbour.png") }));
  assert.ok(!valid({ ...input, original: new File(["photo"], "name\r\nother") }));
  assert.ok(
    !valid({ ...input, large: new File([new Uint8Array(2 * 1024 * 1024 + 1)], "large.webp") }),
  );
});

await test("public sizes exclude the private original and object paths", () => {
  const available = Schema.is(MediaSize);
  assert.ok(available("small"));
  assert.ok(available("large"));
  assert.ok(!available("original"));
  assert.ok(!available("small/../original"));
});
