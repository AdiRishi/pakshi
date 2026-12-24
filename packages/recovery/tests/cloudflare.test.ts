import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempDisposableSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setImmediate as turn } from "node:timers/promises";

import { z } from "zod";

import { cloudflareSource, cloudflareStore } from "../src/index.ts";

const target = {
  accountId: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  databaseId: "7103231a-77db-462f-854f-483a23390fa5",
  token: "operator-token",
};
const account = "https://api.cloudflare.com/client/v4/accounts/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const endpoint = `${account}/d1/database/7103231a-77db-462f-854f-483a23390fa5/export`;
const signed = "https://exports.r2.cloudflarestorage.com/site.sql?X-Amz-Signature=private";
const tables = ["content_entries", "data_bookings", "payments_checkouts"];

const exportBody = z.object({
  current_bookmark: z.string().optional(),
  output_format: z.literal("polling"),
  dump_options: z.object({
    tables: z.array(z.string()),
    no_schema: z.literal(false).optional(),
    no_data: z.literal(false).optional(),
  }),
});

function complete() {
  return Response.json({
    success: true,
    result: {
      status: "complete",
      success: true,
      at_bookmark: "snapshot-1",
      result: { signed_url: signed, filename: "site.sql" },
    },
  });
}

await test("D1 polls a filtered snapshot and downloads the SQL without operator credentials", async () => {
  const sql = 'INSERT INTO "content_entries" ("id") VALUES(42);';
  const source = cloudflareSource(target, async (input, init) => {
    const request = new Request(input, init);
    assert.equal(request.redirect, "error");
    if (request.url === signed) {
      assert.equal(request.method, "GET");
      assert.equal(request.headers.has("authorization"), false);
      return new Response(sql);
    }
    assert.equal(request.url, endpoint);
    assert.equal(request.method, "POST");
    assert.equal(request.headers.get("authorization"), "Bearer operator-token");
    const body = exportBody.parse(await request.json());
    assert.deepEqual(body.dump_options.tables, tables);
    if (body.current_bookmark === "snapshot-1") return complete();
    assert.equal(body.current_bookmark, undefined);
    return Response.json(
      { success: true, result: { status: "active", at_bookmark: "snapshot-1", success: true } },
      { status: 202 },
    );
  });
  const snapshot = await source.exportDatabase(tables);
  assert.equal(snapshot.bookmark, "snapshot-1");
  assert.equal(await new Response(snapshot.sql).text(), sql);
});

await test("an empty or private selection cannot start an export, which could hold every table", async () => {
  const source = cloudflareSource(target, async () => complete());
  for (const selected of [
    [],
    ["media_assets", "staff_session"],
    ["orders_records", "orders_private_links"],
  ])
    await assert.rejects(source.exportDatabase(selected), /only application tables/);
});

await test("a download that fails halfway does not repeat its signed URL", async () => {
  const source = cloudflareSource(target, async (input) => {
    if (new Request(input).url === endpoint) return complete();
    return new Response(
      new ReadableStream({
        pull: () => {
          throw new Error(signed);
        },
      }),
    );
  });
  const { sql } = await source.exportDatabase(tables);
  await assert.rejects(new Response(sql).text(), { message: "D1 download failed." });
});

await test("a download may take hours, but ends after a minute without data", async ({ mock }) => {
  mock.timers.enable({ apis: ["setTimeout"] });
  let sent = 0;
  const source = cloudflareSource(
    { ...target, filesBucketName: "private-files" },
    async (input, init) => {
      const { signal } = new Request(input, init);
      async function pull(controller: ReadableStreamDefaultController) {
        await turn();
        if (sent++ < 60) {
          mock.timers.tick(59_000);
          return controller.enqueue(new Uint8Array(1));
        }
        const ended = once(signal, "abort");
        mock.timers.tick(60_000);
        await ended;
        controller.error(new Error("aborted"));
      }
      return new Response(new ReadableStream({ pull }, { highWaterMark: 0 }));
    },
  );
  const file = await source.readFile("maps/a");
  assert.ok(file);
  let received = 0;
  await assert.rejects(
    async () => {
      for await (const chunk of file) received += chunk.length;
    },
    { message: "R2 file download timed out." },
  );
  assert.equal(received, 60);
});

await test("the files of a module are listed to the last page of the private bucket", async () => {
  const pages = [
    { cursor: null, keys: ["maps/a", "maps/b"], next: "page 2" },
    { cursor: "page 2", keys: ["maps/c"], next: undefined },
  ];
  const provider: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    assert.equal(url.origin + url.pathname, `${account}/r2/buckets/private-files/objects`);
    assert.equal(url.searchParams.get("prefix"), "maps/");
    assert.equal(request.headers.get("authorization"), "Bearer operator-token");
    const page = pages.find(({ cursor }) => cursor === url.searchParams.get("cursor"));
    assert.ok(page);
    return Response.json({
      success: true,
      result: page.keys.map((key) => ({ key, size: 3, etag: "e" })),
      result_info: { is_truncated: page.next !== undefined, cursor: page.next },
    });
  };
  const source = cloudflareSource({ ...target, filesBucketName: "private-files" }, provider);
  assert.deepEqual(await source.listFiles("maps/"), [
    { key: "maps/a", size: 3 },
    { key: "maps/b", size: 3 },
    { key: "maps/c", size: 3 },
  ]);
});

await test("a private file is read by its whole key, and only a missing one reads as nothing", async () => {
  const requested: string[] = [];
  const read = (key: string, status: number) =>
    cloudflareSource({ ...target, filesBucketName: "private-files" }, async (input) => {
      requested.push(new Request(input).url);
      return new Response("file", { status });
    }).readFile(key);
  assert.equal(await new Response(await read("maps/../a?b", 200)).text(), "file");
  assert.deepEqual(requested, [`${account}/r2/buckets/private-files/objects/maps%2F..%2Fa%3Fb`]);
  assert.equal(await read("maps/a", 404), null);
  for (const status of [206, 403])
    await assert.rejects(read("maps/a", status), {
      message: `R2 file download returned HTTP ${status}.`,
    });
});

await test("a file is saved even if Cloudflare is busy at first", async () => {
  using folder = mkdtempDisposableSync(join(tmpdir(), "store-"));
  const file = join(folder.path, "map");
  writeFileSync(file, "harbour");
  const saved: string[] = [];
  let busy = true;
  const store = cloudflareStore(
    { ...target, filesBucketName: "private-files" },
    async (input, init) => {
      if (busy) {
        busy = false;
        return new Response(null, { status: 429, headers: { "Retry-After": "1" } });
      }
      saved.push(await new Request(input, init).text());
      return Response.json({ success: true });
    },
  );
  await store.writeFile("maps/a", file);
  assert.deepEqual(saved, ["harbour"]);
});
