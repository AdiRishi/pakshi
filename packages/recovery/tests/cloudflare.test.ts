import assert from "node:assert/strict";
import { test } from "node:test";

import { z } from "zod";

import { cloudflareSource } from "../src/index.ts";

const target = {
  accountId: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  databaseId: "7103231a-77db-462f-854f-483a23390fa5",
  token: "operator-token",
  mediaBucketName: "production-media",
};
const account = "https://api.cloudflare.com/client/v4/accounts/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const endpoint = `${account}/d1/database/7103231a-77db-462f-854f-483a23390fa5/export`;
const signed = "https://exports.r2.cloudflarestorage.com/site.sql?X-Amz-Signature=private";
const key = "media/261cb5f5-14b0-4f78-ba85-21e204368274/original";
const tables = [
  "content_entries",
  "content_live_6162",
  "data_bookings",
  "payments_checkouts",
  "payments_refunds",
  "payments_paid_events",
  "commerce_gift_changes",
];

const exportBody = z.object({
  current_bookmark: z.string().optional(),
  output_format: z.literal("polling"),
  dump_options: z.object({
    tables: z.array(z.string()),
    no_schema: z.literal(false).optional(),
    no_data: z.literal(false).optional(),
  }),
});

function complete(url = signed) {
  return Response.json({
    success: true,
    result: {
      status: "complete",
      success: true,
      at_bookmark: "snapshot-1",
      result: { signed_url: url, filename: "site.sql" },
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

await test("empty and non-application selections cannot initiate D1 exports", async () => {
  const source = cloudflareSource(target, async () => complete());
  for (const selected of [
    [],
    ["media_assets", "staff_session"],
    ["credentials"],
    ["content_live_616"],
    ["forms_deliveries", "test_webhook_deliveries"],
    ["orders", "orders_links"],
    ["payments_checkouts", "test_payment_sessions"],
    ["payments_refunds", "test_payment_refunds"],
    ["payments_credentials"],
    ["commerce_sessions"],
    ["site_account"],
    ["site_verification"],
  ]) {
    await assert.rejects(source.exportDatabase(selected), /only application tables/);
  }
});

await test("a malformed D1 table inventory cannot disclose the provider response", async () => {
  const source = cloudflareSource(target, async () =>
    Response.json({
      success: true,
      result: [{ success: true, results: [{ names: "private provider response" }] }],
    }),
  );
  await assert.rejects(async () => source.moduleTables?.(), {
    message: "D1 could not list application tables.",
  });
});

await test("D1 rejects a changed bookmark instead of accepting a different snapshot", async () => {
  const source = cloudflareSource(target, async (input, init) => {
    const body = exportBody.parse(await new Request(input, init).json());
    if (body.current_bookmark) return complete();
    return Response.json(
      { success: true, result: { status: "active", at_bookmark: "snapshot-2" } },
      { status: 202 },
    );
  });
  await assert.rejects(source.exportDatabase(tables), /bookmark/);
});

await test("provider errors and insecure download links cannot disclose signed URLs", async () => {
  for (const response of [
    Response.json({ success: true, result: { status: "error", error: signed } }),
    complete("http://exports.example.org/site.sql?signature=private"),
    new Response(signed),
  ]) {
    const source = cloudflareSource(target, async () => response);
    await assert.rejects(source.exportDatabase(tables), { message: "D1 export failed." });
  }
});

await test("a failed signed download does not include transport details", async () => {
  const source = cloudflareSource(target, async (input) => {
    if (new Request(input).url === endpoint) return complete();
    throw new Error(signed);
  });
  await assert.rejects(source.exportDatabase(tables), { message: "D1 download failed." });
});

await test("a failed SQL transfer redacts the signed URL even after the response starts", async () => {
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

await test("R2 reads binary media using a literal object path", async () => {
  const source = cloudflareSource(target, async (input, init) => {
    const request = new Request(input, init);
    assert.equal(request.method, "GET");
    assert.equal(request.url, `${account}/r2/buckets/production-media/objects/${key}`);
    assert.equal(request.headers.get("authorization"), "Bearer operator-token");
    return new Response(Uint8Array.of(0, 128, 255));
  });
  const stream = await source.readObject(key);
  assert.deepEqual(await new Response(stream).bytes(), Uint8Array.of(0, 128, 255));
  await assert.rejects(source.readObject("media/../original"), /Invalid object key/);
  await assert.rejects(source.readObject("payments/attempts/checkout"), /Invalid object key/);
});

await test("missing or partial R2 data fails the backup without exposing the response body", async () => {
  for (const status of [404, 206]) {
    const source = cloudflareSource(target, async () => new Response("private", { status }));
    await assert.rejects(source.readObject(key), {
      message: `R2 media download returned HTTP ${status}.`,
    });
  }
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
  await assert.rejects(cloudflareSource(target, provider).listFiles("maps/"), /valid R2 bucket/);
});

await test("a listing that is cut short or malformed fails the backup", async () => {
  for (const response of [
    { success: true, result: [], result_info: { is_truncated: true } },
    { success: true, result: [{ key: "other/a", size: 1 }] },
    { success: false, result: null },
  ]) {
    const source = cloudflareSource({ ...target, filesBucketName: "private-files" }, async () =>
      Response.json(response),
    );
    await assert.rejects(source.listFiles("maps/"), { message: "R2 file listing failed." });
  }
});

await test("a file's key cannot reach another path of the Cloudflare API", async () => {
  const requested: string[] = [];
  const source = cloudflareSource(
    { ...target, filesBucketName: "private-files" },
    async (input) => {
      requested.push(new Request(input).url);
      return new Response("file");
    },
  );
  for (const key of ["maps/../../../workers", "maps/a?b#c"]) {
    const body = await source.readFile(key);
    assert.equal(await new Response(body).text(), "file");
  }
  assert.deepEqual(requested, [
    `${account}/r2/buckets/private-files/objects/maps%2F..%2F..%2F..%2Fworkers`,
    `${account}/r2/buckets/private-files/objects/maps%2Fa%3Fb%23c`,
  ]);
});

await test("a private file that is gone reads as nothing, and any other refusal is an error", async () => {
  const answer = (status: number) =>
    cloudflareSource({ ...target, filesBucketName: "private-files" }, async () =>
      Response.json({ success: false }, { status }),
    ).readFile("maps/a");
  assert.equal(await answer(404), null);
  await assert.rejects(answer(403), { message: "R2 file download returned HTTP 403." });
});
