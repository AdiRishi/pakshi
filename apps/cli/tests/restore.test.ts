import { join } from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { type SiteDefinition, siteFormat } from "@repo/definition";
import { copyNight, workerCompatibility } from "@repo/definition/hosting";
import { backUp, backupCalls, databaseCalls, fillSite, openBackup } from "@repo/deploy";
import { freePort, runtimeWorker, simulatedRuntime } from "@repo/local";
import { connectToRuntime } from "@repo/local/runtime-client";
import { createStaffClient } from "@repo/staff-client";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import type * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { convertV4MiniflareOptions, Miniflare, Response as WorkerResponse } from "miniflare";
import { expect, it, onTestFinished } from "vitest";

import { openFolder } from "./run-command.ts";

const school: SiteDefinition = {
  format: siteFormat,
  name: "School",
  timeZone: "Europe/London",
  languages: ["en"],
  collections: {
    gallery: {
      made: "records",
      moderated: true,
      fields: { title: { kind: "text" }, sheet: { kind: "file", optional: true } },
    },
  },
  pages: {},
  secrets: [],
  handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
};

const run = <A, E>(
  effect: Effect.Effect<
    A,
    E,
    Layer.Success<typeof NodeServices.layer | typeof FetchHttpClient.layer>
  >,
) => Effect.runPromise(Effect.provide(effect, [NodeServices.layer, FetchHttpClient.layer]));

async function openSchool() {
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const address = "https://school.example";
  const { workers } = convertV4MiniflareOptions({
    workers: [
      simulatedRuntime({
        name: "runtime",
        worker: await runtimeWorker(),
        address,
        studioAddress: url + "/",
        site: () => WorkerResponse.json({ ok: null }),
      }),
      {
        ...workerCompatibility,
        name: "school",
        modules: true,
        script: `export default { async fetch(request, env) {
          if (new URL(request.url).pathname !== "/night") return env.SITE.fetch(request);
          const { night, action } = await request.json();
          return Response.json(await env.HOST.backup(night, action));
        }}`,
        serviceBindings: {
          SITE: { name: "runtime", props: { door: "site" } },
          HOST: { name: "runtime", props: { backup: true } },
        },
      },
    ],
  });
  const local = new Miniflare({
    host: "127.0.0.1",
    port,
    cf: false,
    enableDevRegistry: false,
    workers,
  });
  onTestFinished(() => local.dispose());
  const client = await local.getWorker("school");
  const files = await local.getR2Bucket("FILES", "runtime");
  const runtime = connectToRuntime({
    address: url,
    leave: (key) => files.put(key, ""),
    send: fetch,
  });
  const door = {
    url,
    who: "Runtime",
    headers: Effect.succeed({ Authorization: `Bearer ${await runtime.deployerKey()}` }),
  };
  return {
    deploy: { ...backupCalls(door), ...databaseCalls(door) },
    staff: createStaffClient({ send: runtime.askAsStaff }),
    activate: () => runtime.use(school),
    files,
    get: (path: string) => client.fetch(address + path),
    async night() {
      const night = { day: "2026-12-26", id: "school" };
      await copyNight(async (_, action) => {
        const reply = await client.fetch(address + "/night", {
          method: "POST",
          body: JSON.stringify({ night, action }),
        });
        return Schema.decodeUnknownSync(Schema.Int)(await reply.json());
      });
      return night.day;
    },
    async sheet(id: string) {
      const input = {
        collection: "gallery",
        by: { id },
        language: null,
        include: [],
        withPrivate: false,
      };
      const reply = await client.fetch(address + "/call", {
        method: "POST",
        body: JSON.stringify({
          call: "data.get",
          input,
          actor: "business",
          visitor: null,
          extension: null,
          run: null,
          pressedBy: null,
        }),
      });
      const file = Schema.Struct({ $stored: Schema.Struct({ url: Schema.String }) });
      return Schema.decodeUnknownSync(
        Schema.Struct({ ok: Schema.Struct({ sheet: Schema.NullOr(file) }) }),
      )(await reply.json()).ok.sheet;
    },
  };
}

it("keeps erased uploads out of a restored gallery and reports genuinely missing files", async () => {
  const source = await openSchool();
  await source.activate();
  const { staff } = source;
  const publish = async (id: string) => {
    const record = { collection: "gallery", id };
    const file = await staff.upload(new File([id], id + ".txt", { type: "text/plain" }), {
      accepts: { image: false, types: null, maxMb: null },
    });
    await staff.call("records.create", {
      ...record,
      values: { title: id, sheet: { $stored: { id: file.id } } },
    });
    await staff.call("records.approve", record);
    const sheet = await source.sheet(id);
    if (!sheet) throw new Error("No sheet for " + id);
    return { record, url: sheet.$stored.url, key: "files/" + file.id };
  };
  const first = await publish("clay");
  const second = await publish("kiln");
  const kept = await publish("glaze");
  const missing = await publish("slip");
  await source.files.delete(missing.key);

  const day = await source.night();
  await staff.call("records.delete", { ...first.record, forever: true });
  const folder = join((await openFolder()).path, "backup");
  const from = { account: "local", site: "school", release: 1, secrets: { site: [], runtime: [] } };
  await run(
    backUp(
      { from, runtime: source.deploy, exportTo: () => Effect.die("Unexpected live export") },
      folder,
      day,
    ),
  );
  const backup = await run(openBackup(folder));
  await staff.call("records.delete", { ...second.record, forever: true });
  const erased = await run(source.deploy.erased);

  const copy = await openSchool();
  const receipt = { erasedFiles: [first.key, second.key], missing: [missing.key] };
  expect(await run(fillSite(copy.deploy, backup, erased))).toEqual(receipt);
  // The operator repeats the command after losing the original site.
  expect(await run(fillSite(copy.deploy, backup, { accounts: [], files: [] }))).toEqual(receipt);

  await copy.activate();
  for (const { record, url } of [first, second]) {
    expect((await copy.get(url)).status).toBe(404);
    expect(await copy.sheet(record.id)).toBeNull();
    const { record: saved } = await copy.staff.call("records.open", record);
    expect(saved.values.sheet).toBeNull();
    await copy.staff.call("records.change", {
      ...record,
      version: saved.version,
      values: { title: "Revised" },
    });
    expect(await copy.staff.call("records.approve", record)).toMatchObject({
      values: { title: "Revised", sheet: null },
    });
  }
  expect(await (await copy.get(kept.url)).text()).toBe("glaze");
  expect((await copy.get(missing.url)).status).toBe(500);
  expect((await run(copy.deploy.erased)).files.toSorted()).toEqual(
    [first.key, second.key].toSorted(),
  );
});
