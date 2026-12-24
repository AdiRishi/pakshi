import type { MediaAsset, MediaConfig, MediaUpdate } from "@repo/media-contract";
import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { assert, expect, it } from "vitest";

import Runtime from "../../src/index.ts";
import { memoryQueue } from "../client.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      MEDIA: R2Bucket;
    }
  }
}

const media: MediaConfig = { id: "media" };
const auth = { Authorization: "Bearer host-token" };
const origin = "https://staff";
const png = Uint8Array.fromBase64(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC",
);

function upload() {
  const body = new FormData();
  const photo = new File([png], "harbour.png", { type: "image/png" });
  body.set("original", photo);
  body.set("small", photo);
  body.set("folder", "");
  body.set("alt", "Harbour walk");
  return body;
}

async function start() {
  const runtime = new Runtime(createExecutionContext(), {
    DB: env.DB,
    FILES: env.FILES,
    LIMITER: env.LIMITER,
    JOBS: memoryQueue().queue,
    MEDIA: env.MEDIA,
    CONFIG: { media },
    RUN_ID: "walks",
    STAFF_TOKEN: "host-token",
    MODE: "simulated",
  });
  const initialized = await runtime.fetch(
    new Request(origin + "/initialize", { method: "POST", headers: auth }),
  );
  assert(initialized.ok);
  function staff(permission: string, path: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers);
    headers.set("Authorization", auth.Authorization);
    headers.set("X-Pakshi-Staff", "member");
    headers.set("X-Pakshi-Permissions", JSON.stringify([permission]));
    return runtime.fetch(new Request(origin + "/media" + path, { ...init, headers }));
  }
  return { runtime, staff };
}

it("allows content editors to read private images but reserves changes for the media manager", async () => {
  const { runtime, staff } = await start();
  const uploadResult = await staff("media.manage", "", { method: "POST", body: upload() });
  expect(uploadResult.status).toBe(200);
  const asset = await uploadResult.json<MediaAsset>();
  const path = "/" + asset.id;
  expect((await runtime.fetch(new Request(origin + "/media" + path + "/small"))).status).toBe(401);
  expect((await staff("orders.read", path + "/original")).status).toBe(403);
  const thumbnail = await staff("content.edit", path + "/small");
  expect(thumbnail.headers.get("Cache-Control")).toBe("private, no-store");
  expect(await thumbnail.bytes()).toEqual(png);
  const original = await staff("content.publish", path + "/original");
  expect(original.headers.get("Content-Disposition")).toMatch(/^attachment/);
  expect(await original.bytes()).toEqual(png);
  expect((await staff("content.edit", "", { method: "POST", body: upload() })).status).toBe(403);

  const update: MediaUpdate = {
    version: asset.version,
    archived: true,
    alt: asset.alt,
    folder: "Walks",
  };
  const change = {
    method: "PUT",
    body: JSON.stringify(update),
    headers: { "Content-Type": "application/json" },
  };
  expect((await staff("content.edit", path, change)).status).toBe(403);
  expect((await staff("media.manage", path, change)).status).toBe(200);
  expect((await staff("media.manage", path, change)).status).toBe(409);
  const archived = await staff("content.edit", "?archived=true&folder=Walks");
  expect(await archived.json()).toMatchObject({ items: [{ id: asset.id, archived: true }] });
});

it("rejects malformed and duplicate upload parts before writing a library entry", async () => {
  const { staff } = await start();
  const duplicate = upload();
  duplicate.append("folder", "Other");
  const malformed = new FormData();
  malformed.set("original", "missing.png");
  for (const body of [duplicate, malformed]) {
    expect((await staff("media.manage", "", { method: "POST", body })).status).toBe(400);
  }
  const listing = await staff("media.manage", "");
  expect(await listing.json()).toMatchObject({ items: [] });
});

it("limits total multipart bytes even if the incoming size is unknown", async () => {
  const { staff } = await start();
  let remaining = 14;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (remaining-- > 0) controller.enqueue(new Uint8Array(1024 * 1024));
      else controller.close();
    },
  });
  const result = await staff("media.manage", "", {
    method: "POST",
    headers: { "Content-Type": "multipart/form-data; boundary=upload" },
    body,
  });
  expect(result.status).toBe(413);
});
