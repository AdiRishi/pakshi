import { join } from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { shopCollections, type SiteDefinition, siteFormat } from "@repo/definition";
import { copyNight, workerCompatibility } from "@repo/definition/hosting";
import type { Json } from "@repo/definition/wire";
import {
  backUp,
  backupCalls,
  checkRestoreSource,
  databaseCalls,
  fillSite,
  openBackup,
} from "@repo/deploy";
import { deploymentCalls, runtimeAsker } from "@repo/deploy/shared";
import { freePort, runtimeWorker, simulatedRuntime } from "@repo/local";
import { connectToRuntime } from "@repo/local/runtime-client";
import { createStaffClient, type StaffClient } from "@repo/staff-client";
import { accountId } from "@repo/testing/cloudflare";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import type * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { convertV4MiniflareOptions, Miniflare, Response as WorkerResponse } from "miniflare";
import { expect, it } from "vitest";

import { openFolder, type OnFinish, writeBuild, writeBuildScript } from "../run-command.ts";

const worker = await runtimeWorker();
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

async function openSchool(onTestFinished: OnFinish, definition = school) {
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const address = "https://school.example";
  const { workers } = convertV4MiniflareOptions({
    workers: [
      simulatedRuntime({
        name: "runtime",
        worker,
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
  async function ask(call: string, input: Json, session?: string) {
    const reply = await client.fetch(address + "/call", {
      method: "POST",
      body: JSON.stringify({
        call,
        input,
        actor: session ? "visitor" : "business",
        visitor: session ? { session, guest: null, preview: null, address: null } : null,
        extension: null,
        run: null,
        pressedBy: null,
      }),
    });
    return reply.json();
  }
  const door = {
    url,
    who: "Runtime",
    headers: Effect.succeed({ Authorization: `Bearer ${await runtime.deployerKey()}` }),
  };
  return {
    url,
    guest: createStaffClient({
      send: (path, init) => fetch(new URL(path, url), { ...init, headers: { Origin: url } }),
    }),
    deploy: {
      ...deploymentCalls(runtimeAsker(door)),
      ...backupCalls(door),
      ...databaseCalls(door),
    },
    staff: createStaffClient({ send: runtime.askAsStaff }),
    activate: () => runtime.use(definition),
    runtime,
    ask,
    files,
    get: (path: string, headers: Record<string, string> = {}) =>
      client.fetch(address + path, { headers }),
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
      const reply = await ask("data.get", input);
      const file = Schema.Struct({ $stored: Schema.Struct({ url: Schema.String }) });
      return Schema.decodeUnknownSync(
        Schema.Struct({ ok: Schema.Struct({ sheet: Schema.NullOr(file) }) }),
      )(reply).ok.sheet;
    },
  };
}

it("keeps erased uploads out of a restored gallery and reports genuinely missing files", async ({
  onTestFinished,
}) => {
  const source = await openSchool(onTestFinished);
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
  const backup = await downloadNight(onTestFinished, source, day);
  await staff.call("records.delete", { ...second.record, forever: true });
  const erased = await run(source.deploy.erased);

  const copy = await openSchool(onTestFinished);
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
    expect(await copy.sheet(record.id)).toBeNull();
  }
  expect(await (await copy.get(kept.url)).text()).toBe("glaze");
  expect((await copy.get(missing.url)).status).toBe(500);
  expect((await run(copy.deploy.erased)).files.toSorted()).toEqual(
    [first.key, second.key].toSorted(),
  );
});

it("restores both editions of a course file and keeps its notes restricted to members", async ({
  onTestFinished,
}) => {
  const definition: SiteDefinition = {
    ...school,
    email: { from: "hello@school.example" },
    accounts: { join: "anyone", signInWith: ["email"], fields: {} },
    collections: {
      courses: {
        made: "content",
        fields: {
          title: { kind: "text" },
          sample: { kind: "file" },
          notes: { kind: "file", private: true },
        },
      },
    },
  };
  const source = await openSchool(onTestFinished, definition);
  await source.activate();
  const { staff } = source;
  const upload = (bytes: number[]) =>
    staff.upload(new File([Uint8Array.from(bytes)], "lesson.pdf", { type: "application/pdf" }), {
      accepts: { image: false, types: null, maxMb: null },
    });
  const first = [0, 255, 10, 13];
  const next = [128, 42, 0, 36];
  const notes = [6, 8, 255, 0];
  const { id } = await upload(first);
  const course = { collection: "courses", id: "glazing" };
  const { revision } = await staff.call("content.save_draft", {
    ...course,
    language: "en",
    revision: null,
    seo: null,
    values: {
      title: "Glazing",
      sample: { $stored: { id } },
      notes: { $stored: { id: (await upload(notes)).id } },
    },
  });
  await staff.call("content.publish", { ...course, revision, languages: ["en"] });
  const { medium } = await staff.call("media.open", { id });
  await staff.call("media.replace", { id, by: (await upload(next)).id, alt: {} });
  const member = await staff.call("accounts.create", {
    person: { email: "mira@school.example" },
    invite: false,
  });
  const other = await staff.call("accounts.create", {
    person: { email: "kai@school.example" },
    invite: false,
  });
  await staff.call("access.give", {
    accountId: member.id,
    opens: { courses: course.id },
    until: null,
  });

  const backup = await downloadNight(onTestFinished, source, await source.night());
  const copy = await openSchool(onTestFinished, definition);
  await run(fillSite(copy.deploy, backup, await run(source.deploy.erased)));
  await copy.activate();
  const restored = await copy.staff.call("media.open", { id });
  expect(restored.uses).toMatchObject([{ id: course.id, state: "online" }]);
  expect(await (await copy.get(restored.medium.url)).bytes()).toEqual(Uint8Array.from(next));
  const [original] = restored.former;
  if (!original) throw new Error("The original lesson is missing.");
  await copy.staff.call("media.bring_back", { id, former: original.id });
  expect(await (await copy.get(medium.url)).bytes()).toEqual(Uint8Array.from(first));

  const session = await copy.runtime.signIn(member.id);
  const read = {
    collection: "courses",
    by: { id: course.id },
    language: "en",
    include: [],
    withPrivate: true,
  };
  const file = Schema.Struct({ $stored: Schema.Struct({ url: Schema.String }) });
  const result = Schema.decodeUnknownSync(Schema.Struct({ ok: Schema.Struct({ notes: file }) }))(
    await copy.ask("data.get", read, session),
  );
  const url = result.ok.notes.$stored.url;
  expect((await copy.get(url)).status).toBe(403);
  const nonmember = await copy.runtime.signIn(other.id);
  const preview = await copy.ask("data.get", read, nonmember);
  expect(preview).toMatchObject({ ok: { title: "Glazing", opened: false } });
  expect(preview).not.toHaveProperty("ok.notes");
  const denied = await copy.get(url, { Cookie: "__Host-pakshi-session=" + nonmember });
  expect(denied.status).toBe(403);
  const response = await copy.get(url, { Cookie: "__Host-pakshi-session=" + session });
  expect(await response.bytes()).toEqual(Uint8Array.from(notes));
});

async function downloadNight(
  onTestFinished: OnFinish,
  source: Awaited<ReturnType<typeof openSchool>>,
  day: string,
) {
  const folder = join((await openFolder(onTestFinished)).path, "backup");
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

async function registeredSchool(onTestFinished: OnFinish, definition = school) {
  const source = await openSchool(onTestFinished, definition);
  await source.activate();
  // Simulated sites skip the nightly backup registration.
  await run(source.deploy.askDatabase([{ sql: "INSERT INTO pakshi_backups (began) VALUES (0)" }]));
  return source;
}

it("shows the cutoff and excluded changes even if restore cannot verify the source", async ({
  onTestFinished,
}) => {
  const source = await registeredSchool(onTestFinished);
  const backup = await downloadNight(onTestFinished, source, await source.night());
  const destination = await openFolder(onTestFinished);
  await writeBuildScript(destination, "");
  await writeBuild(destination);
  await destination.write("pakshi.json", JSON.stringify({ account: "0".repeat(32), name: "copy" }));
  const result = await destination.pakshi("restore", backup.at.folder, "--json");
  expect(JSON.parse(result.stdout)).toMatchObject({ error: { code: "RestoreRefused" } });
  expect(result.stderr).toContain(new Date(backup.about.takenAt).toISOString());
  expect(result.stderr).toContain("stay on the original site");
  expect(result.stderr).toContain("won't appear in the copy");
  expect(result.stderr).toMatch(/doesn't reverse payments.*messages.*shipments/u);
});

it("names the workflows whose waiting runs stay out of a backup to a program too", async ({
  onTestFinished,
}) => {
  const { handlers } = school;
  const source = await registeredSchool(onTestFinished, {
    ...school,
    handlers: { ...handlers, workflows: [{ name: "remind", input: {} }] },
  });
  const night = await source.night();
  const folder = await openFolder(onTestFinished, { NODE_OPTIONS: "--import ./account.mjs" });
  await writeBuildScript(folder, "");
  await folder.write("pakshi.json", JSON.stringify({ account: accountId, name: "school" }));
  await folder.write(
    "account.mjs",
    `
    import { fakeAccount } from "${import.meta.resolve("@repo/testing/cloudflare")}";
    const account = fakeAccount();
    process.env.CLOUDFLARE_API_TOKEN = account.token;
    account.buckets.add("school-files");
    for (const name of ["school", "school-runtime"]) {
      const id = crypto.randomUUID();
      account.workers.set(name, {
        name, tags: ["pakshi:school"], subdomain: { enabled: true, previews_enabled: false },
        versions: [{ id, annotations: { "workers/tag": "build=school secrets=0 release=1" },
          main_module: "index.js", compatibility_date: "2026-12-01",
          bindings: [{ type: "durable_object_namespace", name: "OBJECT", class_name: "SiteObject", namespace_id: "${accountId}" }] }],
        deployments: [[{ version_id: id, percentage: 100 }]],
      });
    }
    const send = globalThis.fetch;
    globalThis.fetch = (input, init) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      if (url.hostname !== "school-runtime.try.workers.dev") return account.fetch(request);
      const local = new Request(new URL(url.pathname + url.search, "${source.url}"), request);
      local.headers.set("Authorization", "Bearer ${await source.runtime.deployerKey()}");
      return send(local);
    };
  `,
  );
  const result = await folder.pakshi("backup", "copy", "--night", night, "--json");
  expect(JSON.parse(result.stdout)).toMatchObject({
    folder: "copy",
    workflowsWithoutRuns: ["remind"],
  });
});

it("blocks a pre-setup backup after acceptance and keeps setup closed on an ownerless copy", async ({
  onTestFinished,
}) => {
  const source = await registeredSchool(onTestFinished);
  const read = () => source.deploy.restoreSource;
  const old = await downloadNight(onTestFinished, source, await source.night());
  const check = await run(checkRestoreSource(old.about, read));
  const email = "olga@school.example";
  const nomination = { email, hosted: null, replace: null };
  const sent = await run(source.deploy.inviteFirstOwner(nomination));
  if (sent.status !== "handoff") throw new Error("Expected the first invitation");
  await source.guest.signIn("sign_in.accept_invitation", {
    token: new URL(sent.url).hash.slice(1),
    name: "Olga",
    password: "correct horse battery",
    getsEmails: true,
  });
  expect(await run(source.deploy.removeStaff([email]))).toMatchObject({
    hasOwner: false,
    removed: [email],
  });
  await expect(run(check.recheck)).rejects.toMatchObject({ _tag: "RestoreRefused" });
  const fresh = await downloadNight(onTestFinished, source, await source.night());
  const verified = await run(checkRestoreSource(fresh.about, read));
  const copy = await openSchool(onTestFinished);
  await run(fillSite(copy.deploy, fresh, verified.erased));
  await run(verified.recheck);
  await copy.activate();
  expect(await run(copy.deploy.inviteFirstOwner(nomination))).toEqual({ status: "initialized" });
});

it("invites the first Studio owner after a transferred project moves to standalone", async ({
  onTestFinished,
}) => {
  const source = await registeredSchool(onTestFinished);
  // The simulated Runtime has no hosting console to perform the transfer.
  await run(source.deploy.askDatabase([{ sql: "UPDATE staff_setup SET ownership = 1" }]));
  const backup = await downloadNight(onTestFinished, source, await source.night());
  const verified = await run(checkRestoreSource(backup.about, () => source.deploy.restoreSource));
  const copy = await openSchool(onTestFinished);
  await run(fillSite(copy.deploy, backup, verified.erased));
  await run(verified.recheck);
  await copy.activate();

  const nomination = { email: "olga@school.example", hosted: null, replace: null };
  expect(await run(copy.deploy.inviteFirstOwner(nomination))).toMatchObject({ status: "handoff" });
});

it("expires outstanding invitations on a restored site", async ({ onTestFinished }) => {
  const source = await staffedSchool(onTestFinished);
  const invitation = await source.staff.call("staff.invite", {
    email: "mira@school.example",
    role: "tutor",
  });
  const backup = await downloadNight(onTestFinished, source, await source.night());
  const verified = await run(checkRestoreSource(backup.about, () => source.deploy.restoreSource));
  const copy = await openSchool(onTestFinished);
  await run(fillSite(copy.deploy, backup, verified.erased));
  await run(verified.recheck);
  await copy.activate();
  await expect(
    copy.guest.signIn("sign_in.read_invitation", { token: new URL(invitation.url).hash.slice(1) }),
  ).rejects.toMatchObject({ code: "not_found" });
});

async function staffedSchool(onTestFinished: OnFinish) {
  const source = await registeredSchool(onTestFinished);
  await source.staff.call("staff.save_role", {
    id: "tutor",
    label: "Tutor",
    can: ["gallery.edit"],
  });
  await run(
    source.deploy.askDatabase([
      {
        sql: `INSERT INTO staff_users (id, name, email, emailVerified, createdAt, updatedAt, role, getsEmails)
              VALUES ('ada', 'Ada', 'ada@school.example', 1, 0, 0, 'owner', 1),
                     ('lee', 'Lee', 'lee@school.example', 1, 0, 0, 'tutor', 1)`,
      },
    ]),
  );
  return source;
}

it.for([
  {
    change: "removes a tutor",
    apply: (staff: StaffClient) => staff.call("staff.remove", { id: "lee" }),
  },
  {
    change: "makes a tutor an observer",
    apply: (staff: StaffClient) => staff.call("staff.change_role", { id: "lee", role: "observer" }),
  },
  {
    change: "reduces tutor permissions",
    apply: (staff: StaffClient) =>
      staff.call("staff.save_role", { id: "tutor", label: "Tutor", can: ["gallery.read"] }),
  },
])("refuses the old roster after the owner $change", async ({ apply }, { onTestFinished }) => {
  const source = await staffedSchool(onTestFinished);
  await source.staff.call("staff.save_role", {
    id: "observer",
    label: "Observer",
    can: ["gallery.read"],
  });
  const day = await source.night();
  const backup = await downloadNight(onTestFinished, source, day);
  const read = () => source.deploy.restoreSource;
  const { recheck } = await run(checkRestoreSource(backup.about, read));
  await apply(source.staff);
  await expect(run(recheck)).rejects.toMatchObject({ _tag: "RestoreRefused" });
  const downloaded = await downloadNight(onTestFinished, source, day);
  await expect(run(checkRestoreSource(downloaded.about, read))).rejects.toMatchObject({
    _tag: "RestoreRefused",
  });
});

it("stops launch after an invitation is cancelled and restores the remaining team from a fresh backup", async ({
  onTestFinished,
}) => {
  const source = await staffedSchool(onTestFinished);
  await source.staff.call("staff.invite", { email: "pat@school.example", role: "tutor" });
  const {
    invitations: [invitation],
  } = await source.staff.call("staff.list", {});
  if (!invitation) throw new Error("Expected a pending invitation");
  const backup = await downloadNight(onTestFinished, source, await source.night());
  const read = () => source.deploy.restoreSource;
  const { recheck } = await run(checkRestoreSource(backup.about, read));
  await source.staff.call("staff.cancel_invitation", { id: invitation.id });
  await expect(run(recheck)).rejects.toMatchObject({ _tag: "RestoreRefused" });
  await expect(run(checkRestoreSource(backup.about, read))).rejects.toMatchObject({
    _tag: "RestoreRefused",
  });

  const fresh = await downloadNight(onTestFinished, source, await source.night());
  const verified = await run(checkRestoreSource(fresh.about, read));
  const copy = await openSchool(onTestFinished);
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

const classes: SiteDefinition = {
  ...school,
  collections: {
    courses: { made: "records", fields: { name: { kind: "text" } } },
    families: { made: "records", fields: { name: { kind: "text" } } },
  },
  accounts: {
    join: "anyone",
    signInWith: ["email"],
    fields: {
      families: { kind: "reference", to: "families", many: true, visitor: "read", optional: true },
    },
  },
  email: { from: "hello@school.example" },
  payments: { currencies: { GBP: "stripe" } },
};

async function moveClasses(
  onTestFinished: OnFinish,
  source: Awaited<ReturnType<typeof openSchool>>,
) {
  const fresh = await downloadNight(onTestFinished, source, await source.night());
  const { erased, recheck } = await run(
    checkRestoreSource(fresh.about, () => source.deploy.restoreSource),
  );
  const copy = await openSchool(onTestFinished, classes);
  await run(fillSite(copy.deploy, fresh, erased));
  await run(recheck);
  await copy.activate();
  return copy;
}

it("keeps a purchased class without reopening a gift the owner ended after the snapshot", async ({
  onTestFinished,
}) => {
  const source = await registeredSchool(onTestFinished, classes);
  const { id: accountId } = await source.staff.call("accounts.create", {
    person: { email: "ada@school.example" },
    invite: false,
  });
  const session = await source.runtime.signIn(accountId);
  const sale = await source.ask(
    "payments.start",
    {
      title: "Pottery",
      amount: { $money: [1200, "GBP"] },
      returnTo: "/thanks",
      cameFrom: "/",
      buyer: { name: null, email: null, place: null },
      taxCode: null,
      times: null,
      metadata: {},
      creates: null,
      opens: { courses: "pottery" },
      until: null,
      every: null,
      first: null,
      for: null,
      once: null,
    },
    session,
  );
  const { ok } = Schema.decodeUnknownSync(
    Schema.Struct({ ok: Schema.Struct({ url: Schema.String }) }),
  )(sale);
  await source.runtime.pay(ok.url, "paid");
  await source.runtime.settle();
  const gift = { accountId, opens: { courses: "all" } };
  await source.staff.call("access.give", { ...gift, until: null });
  const purchase = { collection: "courses", opens: "pottery", because: "payment" };
  expect(await source.staff.call("access.list", { accountId })).toEqual(
    expect.arrayContaining([
      expect.objectContaining(purchase),
      expect.objectContaining({ opens: "all", because: "gift" }),
    ]),
  );
  const day = await source.night();
  await source.staff.call("access.end", gift);
  expect(await source.staff.call("access.list", { accountId })).toMatchObject([purchase]);
  const old = await downloadNight(onTestFinished, source, day);
  await expect(
    run(checkRestoreSource(old.about, () => source.deploy.restoreSource)),
  ).rejects.toMatchObject({
    _tag: "RestoreRefused",
  });
  const copy = await moveClasses(onTestFinished, source);
  expect(await copy.staff.call("access.list", { accountId })).toMatchObject([purchase]);
  const student = await copy.runtime.signIn(accountId);
  expect(await copy.ask("access.has", { collection: "courses", id: "pottery" }, student)).toEqual({
    ok: true,
  });
  expect(await copy.ask("access.has", { collection: "courses", id: "drawing" }, student)).toEqual({
    ok: false,
  });
});

async function shareClass(source: Awaited<ReturnType<typeof openSchool>>, id: string) {
  const family = { collection: "families", id };
  await source.staff.call("records.create", { ...family, values: { name: id } });
  const shared = { ...family, opens: { courses: "pottery" } };
  expect(await source.ask("access.share", { ...shared, until: null })).toEqual({ ok: null });
  return shared;
}

it("refuses to restore a withdrawn family gift even when the members stay the same", async ({
  onTestFinished,
}) => {
  const source = await registeredSchool(onTestFinished, classes);
  const gift = await shareClass(source, "rao");
  const { id, version } = await source.staff.call("accounts.create", {
    person: { email: "asha@school.example", families: ["rao"] },
    invite: false,
  });
  const old = await downloadNight(onTestFinished, source, await source.night());
  await source.staff.call("accounts.change", { id, version, values: { name: "Asha" } });
  const read = () => source.deploy.restoreSource;
  const { recheck } = await run(checkRestoreSource(old.about, read));
  await run(recheck);
  expect(await source.ask("access.unshare", gift)).toEqual({ ok: null });
  expect(await source.staff.call("access.list", { accountId: id })).toEqual([]);
  await expect(run(recheck)).rejects.toMatchObject({ _tag: "RestoreRefused" });
  await expect(run(checkRestoreSource(old.about, read))).rejects.toMatchObject({
    _tag: "RestoreRefused",
  });
});

it("stops launch if a student leaves one family and keeps both families' remaining access", async ({
  onTestFinished,
}) => {
  const source = await registeredSchool(onTestFinished, classes);
  await shareClass(source, "rao");
  await shareClass(source, "lee");
  const { id, version } = await source.staff.call("accounts.create", {
    person: { email: "asha@school.example", families: ["rao", "lee"] },
    invite: false,
  });
  const other = await source.staff.call("accounts.create", {
    person: { email: "ben@school.example", families: ["rao"] },
    invite: false,
  });
  const families = async (staff: StaffClient, accountId: string) =>
    (await staff.call("access.list", { accountId }))
      .flatMap(({ through }) => (through ? [through.id] : []))
      .sort((a, b) => a.localeCompare(b));
  expect(await families(source.staff, id)).toEqual(["lee", "rao"]);
  const old = await downloadNight(onTestFinished, source, await source.night());
  const { recheck } = await run(checkRestoreSource(old.about, () => source.deploy.restoreSource));
  await source.staff.call("accounts.change", { id, version, values: { families: ["lee"] } });
  expect(await families(source.staff, id)).toEqual(["lee"]);
  await expect(run(recheck)).rejects.toMatchObject({ _tag: "RestoreRefused" });
  const copy = await moveClasses(onTestFinished, source);
  expect(await families(copy.staff, id)).toEqual(["lee"]);
  expect(await families(copy.staff, other.id)).toEqual(["rao"]);
});

it("stops launch if staff block a student during the move and preserves the block on a fresh move", async ({
  onTestFinished,
}) => {
  const source = await registeredSchool(onTestFinished, classes);
  const { id, version } = await source.staff.call("accounts.create", {
    person: { name: "Asha" },
    invite: false,
  });
  const old = await downloadNight(onTestFinished, source, await source.night());
  const read = () => source.deploy.restoreSource;
  const { recheck } = await run(checkRestoreSource(old.about, read));
  await source.staff.call("accounts.block", { id, version });
  const { blockedAt } = await source.staff.call("accounts.open", { id });
  expect(blockedAt).toBeTypeOf("number");
  await expect(run(recheck)).rejects.toMatchObject({ _tag: "RestoreRefused" });
  await expect(run(checkRestoreSource(old.about, read))).rejects.toMatchObject({
    _tag: "RestoreRefused",
  });

  const copy = await moveClasses(onTestFinished, source);
  expect(await copy.staff.call("accounts.open", { id })).toMatchObject({ blockedAt });
});

it("restores a delivered cash order and stock without bringing back the erased guest", async ({
  onTestFinished,
}) => {
  const shop = { deliverTo: ["GB"], fields: {} };
  const definition = {
    ...classes,
    shop,
    collections: { ...classes.collections, ...shopCollections(shop) },
  };
  const source = await registeredSchool(onTestFinished, definition);
  const { staff } = source;
  const price = { $money: [650, "GBP"] } as const;
  const free = { $money: [0, "GBP"] } as const;
  await staff.call("shop.import_products", {
    publish: true,
    products: [{ title: "Tea", slug: "tea", variants: [{ line: 2, stock: 3, price }] }],
  });
  const list = { cursor: null, search: null, show: "all" } as const;
  const [tea] = (await staff.call("stock.list", list)).items;
  if (!tea) throw new Error("Missing tea");
  await staff.call("shop.save_delivery", {
    id: "post",
    revision: 0,
    name: { en: "Post" },
    help: {},
    collects: false,
    goesTo: ["GB"],
    notTo: [],
    notFor: [],
    freeFrom: null,
    price: { by: "order", price: free },
  });
  await staff.call("ways_to_pay.save_cash", {
    isOn: true,
    fee: free,
    most: null,
    onlyWhole: false,
    deliveries: null,
  });
  const id = crypto.randomUUID();
  const { revision } = await staff.call("orders.save_draft", {
    id,
    revision: 0,
    accountId: null,
    language: "en",
    market: "default",
    name: "Sophie Bell",
    email: "sophie@home.example",
    phone: null,
    address: {
      line1: "1 Mill Street",
      line2: "",
      city: "Leeds",
      region: "",
      postcode: "LS1 1AA",
      country: "GB",
    },
    items: [{ variant: tea.variant, quantity: 1 }],
    code: null,
    delivery: "post",
    payBy: "cash",
    deposit: null,
  });
  const { confirmation } = await staff.call("orders.review_draft", { id, revision });
  await staff.call("orders.submit_draft", { id, revision, confirmation });
  await staff.call("orders.send", { id, tracking: "POST-1" });
  await staff.call("orders.report", { id, parcel: null, state: "delivered" });
  await source.runtime.settle();
  const { number, personId, funding } = await staff.call("orders.get", { order: id });
  const receipt = funding?.payments[0];
  if (!personId || !receipt) throw new Error("Expected a guest order with a cash receipt");

  const backup = await downloadNight(onTestFinished, source, await source.night());
  const guest = await staff.call("accounts.open", { id: personId });
  await staff.call("accounts.delete", { id: personId, version: guest.version });

  const { erased, recheck } = await run(
    checkRestoreSource(backup.about, () => source.deploy.restoreSource),
  );
  const copy = await openSchool(onTestFinished, definition);
  await run(fillSite(copy.deploy, backup, erased));
  await run(recheck);
  await copy.activate();
  expect(await copy.staff.call("orders.get", { order: id })).toMatchObject({
    status: "delivered",
    lines: [{ title: "Tea", quantity: 1 }],
    personId: null,
    buyer: { name: "", email: "" },
    address: null,
    parcels: [{ address: null, tracking: null }],
    funding: {
      paid: price,
      payments: [{ id: receipt.id, state: "paid", way: "cash", amount: price }],
    },
  });
  expect(await copy.staff.call("orders.list", list)).toMatchObject({ items: [{ id, number }] });
  expect(await copy.staff.call("stock.list", list)).toMatchObject({
    items: [{ variant: tea.variant, onShelf: 2, available: 2, promised: 0 }],
  });
});

const lessons = {
  made: "records",
  fields: { courseId: { kind: "reference", to: "courses" } },
} as const;
const timetable = { ...classes, collections: { ...classes.collections, lessons } };
const scoped = (staffScope: string, renamedFrom?: string): SiteDefinition => ({
  ...classes,
  collections: {
    ...classes.collections,
    lessons: {
      made: "records",
      staffScope,
      fields: {
        [staffScope]: { kind: "reference", to: "courses", ...(renamedFrom && { renamedFrom }) },
      },
    },
  },
});

async function scopedSchool(onTestFinished: OnFinish) {
  const source = await registeredSchool(onTestFinished, timetable);
  const { staff, deploy } = source;
  const { id } = await staff.call("staff.me", {});
  for (const courseId of ["art", "music"]) {
    await staff.call("records.create", {
      collection: "courses",
      id: courseId,
      values: { name: courseId },
    });
    await staff.call("records.create", {
      collection: "lessons",
      id: courseId,
      values: { courseId },
    });
  }
  const definition = scoped("courseId");
  await run(deploy.prepare(definition));
  // Preparation installs the membership watches. Model the saved policy without serving it.
  await run(
    deploy.askDatabase([
      {
        sql: "UPDATE pakshi_releases SET definition = ? WHERE live_at IS NOT NULL",
        params: [JSON.stringify(definition)],
      },
      {
        sql: "INSERT INTO staff_active_scopes VALUES ('lessons', 'course_id:reference:courses', 'courses')",
      },
      {
        sql: "INSERT INTO staff_assignments VALUES (?, 'courses', 'art', 'manager')",
        params: [id],
      },
    ]),
  );
  return source;
}

it("accepts a renamed scope reference but stops restore when the stored reference changes", async ({
  onTestFinished,
}) => {
  const source = await scopedSchool(onTestFinished);
  const saved = (definition: SiteDefinition) =>
    run(
      source.deploy.askDatabase([
        {
          sql: "UPDATE pakshi_releases SET definition = ? WHERE live_at IS NOT NULL",
          params: [JSON.stringify(definition)],
        },
      ]),
    );
  const backup = await downloadNight(onTestFinished, source, await source.night());
  await saved(scoped("classId", "courseId"));
  const { recheck } = await run(
    checkRestoreSource(backup.about, () => source.deploy.restoreSource),
  );
  await saved(scoped("classId"));
  await expect(run(recheck)).rejects.toMatchObject({ _tag: "RestoreRefused" });
});

it("stops launch when two lessons swap valid courses after the source check", async ({
  onTestFinished,
}) => {
  const source = await scopedSchool(onTestFinished);
  const backup = await downloadNight(onTestFinished, source, await source.night());
  const { recheck } = await run(
    checkRestoreSource(backup.about, () => source.deploy.restoreSource),
  );
  await run(
    source.deploy.askDatabase([
      { sql: "UPDATE records_courses SET \"name:text\" = 'Painting' WHERE id = 'art'" },
    ]),
  );
  await run(recheck);
  await run(
    source.deploy.askDatabase([
      {
        sql: `UPDATE records_lessons SET "course_id:reference:courses" =
      CASE id WHEN 'art' THEN 'music' ELSE 'art' END`,
      },
    ]),
  );
  await expect(run(recheck)).rejects.toMatchObject({ _tag: "RestoreRefused" });
});

it("rejects a backup with a stale assignment even if it still matches the source", async ({
  onTestFinished,
}) => {
  const source = await scopedSchool(onTestFinished);
  await run(source.deploy.askDatabase([{ sql: "DELETE FROM records_courses WHERE id = 'art'" }]));
  await expect(downloadNight(onTestFinished, source, await source.night())).rejects.toMatchObject({
    _tag: "RestoreRefused",
  });
});

it("leaves the owner's approval for a prepared release on the original site", async ({
  onTestFinished,
}) => {
  const source = await registeredSchool(onTestFinished, timetable);
  await source.staff.call("staff.me", {});
  const release = await run(source.deploy.prepare(scoped("courseId")));
  const { revision } = await source.staff.call("staff.scope_review", { release });
  await source.staff.call("staff.approve_scope", { release, revision });
  expect((await source.staff.call("staff.scope_review", { release })).approved).toBe(true);
  const backup = await downloadNight(onTestFinished, source, await source.night());
  const { erased } = await run(checkRestoreSource(backup.about, () => source.deploy.restoreSource));
  const copy = await openSchool(onTestFinished, timetable);
  await run(fillSite(copy.deploy, backup, erased));
  expect(
    await run(copy.deploy.askDatabase([{ sql: "SELECT digest FROM staff_scope_reviews" }])),
  ).toEqual([[]]);
});

it("retires assignments without a directory on restore and detects source access changes", async ({
  onTestFinished,
}) => {
  const source = await registeredSchool(onTestFinished, classes);
  const { staff } = source;
  const { id } = await staff.call("staff.me", {});
  const role = { id: "guide", label: "Guide" };
  await staff.call("staff.save_role", { ...role, can: ["courses.edit"] });
  await staff.call("records.create", { collection: "courses", id: "art", values: { name: "Art" } });
  // A backup can contain grants from a definition that no longer controls these records.
  await run(
    source.deploy.askDatabase([
      {
        sql: `INSERT INTO staff_assignments (staff_id, directory, target, role)
      VALUES (?, 'courses', 'art', 'guide'), (?, 'families', NULL, 'manager')`,
        params: [id, id],
      },
    ]),
  );
  const backup = await downloadNight(onTestFinished, source, await source.night());
  const verified = await run(checkRestoreSource(backup.about, () => source.deploy.restoreSource));
  const copy = await openSchool(onTestFinished, classes);
  await run(fillSite(copy.deploy, backup, verified.erased));
  await run(verified.recheck);
  await copy.activate();
  expect(await copy.staff.call("staff.assignments", { id })).toMatchObject({
    directories: [],
    assignments: [],
  });
  expect(
    await run(copy.deploy.askDatabase([{ sql: "SELECT role FROM staff_assignments" }])),
  ).toEqual([[]]);
  await staff.call("staff.save_role", { ...role, can: ["courses.read"] });
  await expect(run(verified.recheck)).rejects.toMatchObject({ _tag: "RestoreRefused" });
  await staff.call("staff.save_role", { ...role, can: ["courses.edit"] });
  await run(verified.recheck);
  await run(
    source.deploy.askDatabase([
      { sql: "DELETE FROM staff_assignments WHERE directory = 'families'" },
    ]),
  );
  await expect(run(verified.recheck)).rejects.toMatchObject({ _tag: "RestoreRefused" });
});

it("refuses a restore after the site downgrades a role used only by assignments", async ({
  onTestFinished,
}) => {
  const withRole = (can: "courses.edit" | "courses.read") => ({
    ...classes,
    roles: { tutor: { label: "Tutor", can: [can] } },
  });
  const source = await registeredSchool(onTestFinished, withRole("courses.edit"));
  const { staff } = source;
  const { id } = await staff.call("staff.me", {});
  await run(
    source.deploy.askDatabase([
      {
        sql: "INSERT INTO staff_assignments (staff_id, directory, target, role) VALUES (?, 'courses', NULL, 'tutor')",
        params: [id],
      },
    ]),
  );
  const backup = await downloadNight(onTestFinished, source, await source.night());
  const verified = await run(checkRestoreSource(backup.about, () => source.deploy.restoreSource));
  // Change just the source permissions, without an activation retiring the grant.
  await run(
    source.deploy.askDatabase([
      {
        sql: "UPDATE pakshi_releases SET definition = ? WHERE live_at IS NOT NULL",
        params: [JSON.stringify(withRole("courses.read"))],
      },
    ]),
  );
  await expect(run(verified.recheck)).rejects.toMatchObject({ _tag: "RestoreRefused" });
});
