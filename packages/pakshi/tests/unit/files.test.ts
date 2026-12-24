import assert from "node:assert/strict";
import { test } from "node:test";

import { serveFile, type AssetsBinding } from "pakshi/server";

/**
 * Like Cloudflare, it ignores a range, and then leaves out `Cache-Control`. It doesn't say how long
 * a file is.
 */
const files: AssetsBinding = {
  async fetch({ url, headers: asked }) {
    if (new URL(url).pathname !== "/film.mp4") return new Response(null, { status: 404 });
    const headers = new Headers({ "Content-Type": "video/mp4", ETag: '"first"' });
    if (!asked.has("Range")) headers.set("Cache-Control", "public, max-age=0, must-revalidate");
    return new Response("0123456789", { headers });
  },
};
const ask = (path: string, headers: Record<string, string> = {}) =>
  serveFile(new Request("https://walks.example" + path, { headers }), files);

await test("a player can skip to any part of a public film", async () => {
  const cases = [
    ["bytes=0-1", 206, "bytes 0-1/10", "01"],
    ["bytes=7-", 206, "bytes 7-9/10", "789"],
    ["bytes=-2", 206, "bytes 8-9/10", "89"],
    ["bytes=8-99", 206, "bytes 8-9/10", "89"],
    ["bytes=10-", 416, "bytes */10", ""],
    ["bytes=5-2", 200, null, "0123456789"],
  ] as const;
  for (const [range, status, part, body] of cases) {
    const answer = await ask("/film.mp4", { Range: range });
    assert.equal(answer?.status, status, range);
    assert.equal(answer.headers.get("Content-Range"), part);
    assert.equal(answer.headers.get("Content-Type"), "video/mp4");
    assert.equal(answer.headers.get("Cache-Control"), "public, max-age=0, must-revalidate");
    assert.equal(await answer.text(), body);
  }
});

await test("a player that has the start of an older film gets all of the new one", async () => {
  const answer = await ask("/film.mp4", { Range: "bytes=5-", "If-Range": '"older"' });
  assert.equal(answer?.status, 200);
  assert.equal(await answer.text(), "0123456789");
});

await test("the site answers a path that has no file", async () => {
  assert.equal(await ask("/sitemap.xml"), undefined);
});
