import { createExecutionContext } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { expect, it } from "vitest";

import Gateway from "../../src/index.ts";

const photo =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAACAQAAAACx+ouKAAAADElEQVQI12NoYGgAAAIEAQEcETK/AAAAAElFTkSuQmCC";

const upgraded = {
  runtime: "runtime-33f648e44a25e29633296dface0e5b961b1bdc8e",
  runtimeAttempt: "06f6fa0c-6ade-4636-8d48-536c9c9d8065",
};

function gateway(props: {
  project: string;
  environment: string;
  runtime: string;
  nonce?: string;
  runtimeAttempt?: string;
  schema?: string;
  discountSite?: string;
}) {
  return new Gateway(Object.assign(createExecutionContext(), { props }), {
    ENVIRONMENT: "preview",
    SITES: {
      get() {
        throw new Error("Unexpected site call");
      },
    },
    RUNTIMES: {
      get(name) {
        const repair = {
          id: "tourer",
          owner: "rider",
          createdAt: 1,
          version: "v1",
          values: { bike: name },
        };
        return {
          async collection() {
            throw new Error("This collection revision has not been prepared.");
          },
          async ready(revision) {
            if (revision === "0".repeat(64))
              throw new Error("This collection revision has not been prepared.");
            return name === "runtime-preview-walks" || name === upgraded.runtime
              ? "walks-preview-run-42"
              : "other-run";
          },
          async shop() {
            throw new Error("No shop installed");
          },
          async invoke({ method }) {
            return { name, method };
          },
          async contentList() {
            return { items: [], nextCursor: null };
          },
          async contentGet(collection, id, query) {
            return {
              id,
              collection,
              locale: query.locale ?? "en",
              revision: "public",
              data: { name },
            };
          },
          async contentPreview() {
            return null;
          },
          async mediaGetMany(ids) {
            return ids.map((id) => ({
              id,
              alt: name,
              width: 320,
              height: 180,
              variants: [{ size: "small", width: 320, height: 180, type: "image/webp" }],
            }));
          },
          async mediaRead(id, size) {
            if (name !== "runtime-preview-walks" || id !== "harbour" || size !== "small")
              return new Response(null, { status: 404 });
            return new Response(Uint8Array.of(0, 42, 255), {
              headers: { "Content-Type": "image/webp", "Cache-Control": "private, no-store" },
            });
          },
          async authHandle() {
            return new Response(null, { status: 404 });
          },
          async authUser() {
            return null;
          },
          async recordCreate() {
            return { status: "forbidden" };
          },
          async recordCreateIfAbsent(collection, key, values, cookie) {
            if (
              collection !== "repairs" ||
              key !== "first" ||
              values.bike !== "Tourer" ||
              cookie !== "session"
            )
              return { status: "forbidden" };
            return { status: "saved", record: repair };
          },
          async recordGet(collection, id, cookie) {
            return collection === "repairs" && id === repair.id && cookie === "session"
              ? repair
              : null;
          },
          async recordUpdate(collection, id, version, changes, cookie) {
            if (
              collection !== "repairs" ||
              id !== repair.id ||
              changes.note !== null ||
              cookie !== "session"
            )
              return { status: "forbidden" };
            return { status: version === "v0" ? "conflict" : "invalid" };
          },
          async recordList(collection, query, cookie) {
            if (
              collection !== "repairs" ||
              cookie !== "session" ||
              !(query instanceof Object) ||
              query.where?.bike !== "Tourer"
            )
              return null;
            return { items: [repair], nextCursor: null };
          },
          async guest() {
            return "guest";
          },
          async get() {
            return null;
          },
          async upload(form, input, request, credential) {
            if (name !== "runtime-preview-walks" || credential !== "guest") {
              return { status: "forbidden" };
            }
            if (
              form !== "enquiry" ||
              input.question !== "photo" ||
              (await request.bytes()).toBase64() !== photo
            ) {
              return { status: "invalid", errors: { photo: "file" } };
            }
            return { status: "uploaded", id: "0143a39d-383d-4ab9-8bd3-21c8216640d7" };
          },
          async submit() {
            return { status: "forbidden" };
          },
        };
      },
    },
  });
}

const target = { project: "walks", environment: "preview", runtime: "runtime-preview-walks" };
const preview = { ...target, nonce: "a".repeat(64) };

it("never falls back to the installation fields when the bound schema is missing", async () => {
  const site = gateway({ ...preview, schema: "0".repeat(64) });
  const ready = new Request("https://runtime/ready");
  await expect(site.fetch(ready)).rejects.toThrow("not been prepared");
  await expect(site.contentList("walks", {})).rejects.toThrow("not been prepared");
  await expect(site.recordGet("repairs", "tourer", "session")).rejects.toThrow("not been prepared");
});

it("proves which collection revision the staged site uses", async () => {
  const before = gateway({ ...preview, schema: "b".repeat(64) });
  const after = gateway({ ...preview, schema: "c".repeat(64) });
  const ready = new Request("https://runtime/ready");
  expect(await (await after.fetch(ready)).text()).not.toBe(
    await (await before.fetch(ready)).text(),
  );
});

it("routes private records through the bound Runtime with the visitor session and reviewed version", async () => {
  const api = gateway(preview);
  const repair = await api.recordGet("repairs", "tourer", "session");
  expect(repair?.values).toEqual({ bike: "runtime-preview-walks" });
  const query = { where: { bike: "Tourer" } };
  expect(await api.recordList("repairs", query, "session")).toEqual({
    items: [repair],
    nextCursor: null,
  });
  expect(await api.recordCreateIfAbsent("repairs", "first", { bike: "Tourer" }, "session")).toEqual(
    { status: "saved", record: repair },
  );
  expect(await api.recordUpdate("repairs", "tourer", "v0", { note: null }, "session")).toEqual({
    status: "conflict",
  });
  const other = gateway({
    ...preview,
    environment: "production",
    runtime: "runtime-production-walks",
  });
  await expect(async () => other.recordGet("repairs", "tourer", "session")).rejects.toThrow(
    "Invalid Runtime identity",
  );
  await expect(async () => other.recordList("repairs", query, "session")).rejects.toThrow(
    "Invalid Runtime identity",
  );
  await expect(async () =>
    other.recordCreateIfAbsent("repairs", "first", { bike: "Tourer" }, "session"),
  ).rejects.toThrow("Invalid Runtime identity");
  await expect(async () =>
    other.recordUpdate("repairs", "tourer", "v0", { note: null }, "session"),
  ).rejects.toThrow("Invalid Runtime identity");
});

it("a module operation cannot select a Runtime from its input", async () => {
  const request = {
    name: "reservations",
    version: "1.0.0",
    method: "reserve",
    input: { runtime: "runtime-production-walks" },
  };
  await expect(gateway(preview).invoke(request)).resolves.toEqual({
    name: "runtime-preview-walks",
    method: "reserve",
  });
  await expect(async () =>
    gateway({ ...preview, project: "other" }).invoke(request),
  ).rejects.toThrow("Invalid Runtime identity");
});

it("forwards a guest upload only to its bound project", async () => {
  const body = Uint8Array.fromBase64(photo);
  const input = {
    revision: 1,
    question: "photo",
    filename: "walk.png",
    type: "image/png",
    size: body.length,
  } as const;
  const request = new Request("https://site/upload", { method: "POST", body });
  const other = gateway({ ...preview, project: "other" });
  await expect(async () => other.upload("enquiry", input, request, "guest")).rejects.toThrow(
    "Invalid Runtime identity",
  );
  const api = gateway(preview);
  expect(await api.upload("enquiry", input, request, await api.guest())).toEqual({
    status: "uploaded",
    id: "0143a39d-383d-4ab9-8bd3-21c8216640d7",
  });
});

it.each([
  ["a".repeat(64), "3f226bc842d691c8a040ae760b181e771f3ef104b3aea7dce2e0343a06533da1"],
  ["b".repeat(64), "fc6600aa2eb74deec005e1d6467888e96b2c6325dce1a48a971e65c41465b1a2"],
])("proves the bound Runtime's run ID with nonce %s", async (nonce, proof) => {
  const response = await gateway({ ...target, nonce }).fetch(
    new Request("https://runtime/ready", {
      headers: { "X-Runtime": "runtime-preview-other" },
    }),
  );
  expect(await response.text()).toBe(proof);
});

it("keeps both releases bound to their own Runtime when the run ID stays the same", async () => {
  const candidate = gateway({ ...preview, ...upgraded });
  const request = new Request("https://runtime/ready");
  expect(await (await candidate.fetch(request)).text()).toBe(
    "b2409622729faf2e59f9a8954ba411b0b7d36f1b8877ec4a510a2926efca88d4",
  );
  const operation = {
    name: "reservations",
    version: "1.0.0",
    method: "reserve",
    input: { runtime: "runtime-preview-walks" },
  };
  expect(await candidate.invoke(operation)).toMatchObject({ name: upgraded.runtime });
  expect(await gateway(preview).invoke(operation)).toMatchObject({ name: "runtime-preview-walks" });
});

it("includes the publisher's exact discount destination in the readiness proof", async () => {
  const api = gateway({
    ...preview,
    schema: "b".repeat(64),
    discountSite: "site-0123456789ab-1-cccccccccccccccccccccccccccccccc",
  });
  const response = await api.fetch(
    new Request("https://runtime/ready", {
      headers: { "X-Pakshi-Site": "site-0123456789ab-2-dddddddddddddddddddddddddddddddd" },
    }),
  );
  expect(await response.text()).toBe(
    "a5f400af7192cb6c682aa74ede36d04ce03c919e27c1957f3ab97335ff0a9592",
  );
  expect((await api.fetch(new Request("https://runtime/discount"))).status).toBe(404);
});

it.each([
  target,
  { ...preview, nonce: "A".repeat(64) },
  { ...preview, nonce: "a".repeat(63) },
  { ...preview, schema: "unrecognized" },
  { ...preview, discountSite: "site-0123456789ab-1-cccccccccccccccccccccccccccccccc" },
  { ...preview, discountSite: "runtime-preview-other", schema: "b".repeat(64) },
  { ...preview, runtime: "runtime-preview-other" },
  { ...preview, runtime: "runtime-production-walks" },
  { ...preview, environment: "production", runtime: "runtime-production-walks" },
  { ...preview, ...upgraded, project: "other" },
  { ...preview, ...upgraded, runtimeAttempt: crypto.randomUUID() },
  { ...preview, ...upgraded, runtime: "runtime-preview-walks" },
  { ...preview, runtime: upgraded.runtime },
])("rejects inconsistent identity %o before issuing a guest", async (props) => {
  await expect(async () => gateway(props).guest()).rejects.toThrow("Invalid Runtime identity");
});

declare global {
  namespace Cloudflare {
    interface GlobalProps {
      mainModule: typeof import("../../src/index.ts");
    }
  }
}

it("rejects RPC from a binding without identity props", async () => {
  await expect(async () => await exports.default.guest()).rejects.toThrow(
    "Invalid Runtime identity",
  );
});

it("resolves content against the bound project and environment", async () => {
  const page = await gateway(preview).contentGet("walks", "harbour", { locale: "fr" });
  expect(page).toEqual({
    id: "harbour",
    collection: "walks",
    locale: "fr",
    revision: "public",
    data: { name: "runtime-preview-walks" },
  });
  await expect(async () =>
    gateway({ ...preview, project: "other" }).contentPreview("grant"),
  ).rejects.toThrow("Invalid Runtime identity");
});

it("keeps media metadata and image bytes scoped to the same project", async () => {
  const api = gateway(preview);
  expect(await api.mediaGetMany(["harbour"])).toMatchObject([
    { id: "harbour", alt: "runtime-preview-walks" },
  ]);
  const small = await api.mediaRead("harbour", "small");
  expect(small.headers.get("Content-Type")).toBe("image/webp");
  expect(small.headers.get("Cache-Control")).toContain("no-store");
  expect(await small.bytes()).toEqual(Uint8Array.of(0, 42, 255));
  expect((await api.mediaRead("harbour", "large")).status).toBe(404);
  const other = gateway({ ...preview, project: "other" });
  await expect(async () => other.mediaGetMany(["harbour"])).rejects.toThrow(
    "Invalid Runtime identity",
  );
  await expect(async () => other.mediaRead("harbour", "small")).rejects.toThrow(
    "Invalid Runtime identity",
  );
});
