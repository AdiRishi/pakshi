import { join } from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { type SiteDefinition, siteFormat } from "@repo/definition";
import { copyNight, workerCompatibility } from "@repo/definition/hosting";
import {
  backUp,
  backupCalls,
  checkRestoreSource,
  databaseCalls,
  fillSite,
  openBackup,
} from "@repo/deploy";
import { freePort, runtimeWorker, simulatedRuntime } from "@repo/local";
import { connectToRuntime } from "@repo/local/runtime-client";
import { createStaffClient, type StaffClient } from "@repo/staff-client";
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
  const backup = await downloadNight(source, day);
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

async function downloadNight(source: Awaited<ReturnType<typeof openSchool>>, day: string) {
  const folder = join((await openFolder()).path, "backup");
  const from = { account: "local", site: "school", release: 1, secrets: { site: [], runtime: [] } };
  await run(
    backUp(
      { from, runtime: source.deploy, exportTo: () => Effect.die("Unexpected live export") },
      folder,
      day,
    ),
  );
  return run(openBackup(folder));
}

async function staffedSchool() {
  const source = await openSchool();
  await source.activate();
  await source.staff.call("staff.save_role", {
    id: "tutor",
    label: "Tutor",
    can: ["gallery.edit"],
  });
  await run(
    source.deploy.askDatabase([
      // Simulated sites skip the nightly backup registration.
      { sql: "INSERT INTO pakshi_backups (began) VALUES (0)" },
      {
        sql: `INSERT INTO staff_users (id, name, email, emailVerified, createdAt, updatedAt, role, getsEmails)
              VALUES ('ada', 'Ada', 'ada@school.example', 1, 0, 0, 'owner', 1),
                     ('lee', 'Lee', 'lee@school.example', 1, 0, 0, 'tutor', 1)`,
      },
    ]),
  );
  return source;
}

it.each([
  {
    change: "removes a tutor",
    apply: (staff: StaffClient) => staff.call("staff.remove", { id: "lee" }),
  },
  {
    change: "makes a tutor an observer",
    apply: async (staff: StaffClient) => {
      await staff.call("staff.save_role", {
        id: "observer",
        label: "Observer",
        can: ["gallery.read"],
      });
      await staff.call("staff.change_role", { id: "lee", role: "observer" });
    },
  },
  {
    change: "reduces tutor permissions",
    apply: (staff: StaffClient) =>
      staff.call("staff.save_role", { id: "tutor", label: "Tutor", can: ["gallery.read"] }),
  },
])("refuses the old roster after the owner $change", async ({ apply }) => {
  const source = await staffedSchool();
  const day = await source.night();
  await apply(source.staff);
  const backup = await downloadNight(source, day);
  await expect(
    run(checkRestoreSource(backup.about, () => source.deploy.erased)),
  ).rejects.toMatchObject({
    _tag: "RestoreRefused",
  });
});

it("stops launch after an invitation is cancelled and restores the remaining team from a fresh backup", async () => {
  const source = await staffedSchool();
  await source.staff.call("staff.invite", { email: "pat@school.example", role: "tutor" });
  const {
    invitations: [invitation],
  } = await source.staff.call("staff.list", {});
  if (!invitation) throw new Error("Expected a pending invitation");
  const backup = await downloadNight(source, await source.night());
  const read = () => source.deploy.erased;
  const { recheck } = await run(checkRestoreSource(backup.about, read));
  await source.staff.call("staff.cancel_invitation", { id: invitation.id });
  await expect(run(recheck)).rejects.toMatchObject({ _tag: "RestoreRefused" });
  await expect(run(checkRestoreSource(backup.about, read))).rejects.toMatchObject({
    _tag: "RestoreRefused",
  });

  const fresh = await downloadNight(source, await source.night());
  const verified = await run(checkRestoreSource(fresh.about, read));
  const copy = await openSchool();
  await run(fillSite(copy.deploy, fresh, verified.erased));
  await run(verified.recheck);
  await copy.activate();
  const team = await copy.staff.call("staff.list", {});
  expect(team.invitations).toEqual([]);
  expect(team.members).toMatchObject([
    { id: "ada", role: { id: "owner" } },
    { id: "developer", role: { id: "owner" } },
    { id: "lee", role: { id: "tutor" } },
  ]);
});
