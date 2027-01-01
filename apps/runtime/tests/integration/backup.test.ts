import { type SiteDefinition, siteFormat } from "@repo/definition";
import { newDeployerKey, whichReleasePath } from "@repo/definition/hosting";
import { env, exports } from "cloudflare:workers";
import { assert, expect, it } from "vitest";

import type { Door } from "../../src/door.ts";
import { inDatabase, rows } from "../support/database.ts";
import { advanceTo, askAsSite, openAsOwner, openSite, settle } from "../support/studio.ts";
import { applyRestoreRules, backupInfo, openDeployer, withKey } from "./deployer.ts";

const definition: SiteDefinition = {
  format: siteFormat,
  name: "A site",
  timeZone: "Europe/London",
  languages: ["en"],
  collections: {},
  pages: {},
  secrets: [],
  handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
};

it("can disconnect a site with no payment provider before and after deployment", async () => {
  const { post } = await openDeployer();
  const disconnect = async () => (await post("/deploy/disconnect", "{}")).json();
  expect(await disconnect()).toEqual({ webhooks: [] });
  await openSite(definition);
  expect(await disconnect()).toEqual({ webhooks: [] });
});

it("refuses hosted succession with an ordinary standalone deployment credential", async () => {
  await openSite(definition);
  const { post } = await openDeployer();
  const payload = {
    studio: "https://studio.example",
    request: { id: crypto.randomUUID(), ownership: 0, decision: { kind: "read" } },
  };
  expect((await post("/deploy/studio-succession", JSON.stringify(payload))).status).toBe(422);
});

it("changes the restore identity used to reject approvals from the previous database", async () => {
  await openSite(definition);
  const restore = async () => (await askAsSite("data.restore_id", {}, null)).json();
  expect(await restore()).toMatchObject({ ok: null });
  await applyRestoreRules();
  expect(await restore()).toMatchObject({ ok: expect.stringContaining("choir") });
});

it("only has rules for a backup that fit the tables of the modules", async () => {
  const { post } = await openDeployer();
  await post("/deploy/prepare", JSON.stringify(definition));
  const { migrations, rules } = await backupInfo();
  expect(migrations).not.toHaveProperty("payments");
  expect(migrations).not.toHaveProperty("search");
  expect(migrations).not.toHaveProperty("invoices");
  const { without, files, afterwards, withoutKey } = rules;
  expect(without).toContain("staff_scope_reviews");
  expect(without).not.toContain("staff_active_scopes");
  const statements = [
    ...without.map((table) => `DELETE FROM ${table}`),
    ...files,
    ...afterwards,
    ...withoutKey,
  ];
  const run = inDatabase((sql) => statements.forEach((statement) => sql.exec(statement)));
  await expect(run).resolves.toBeUndefined();
});

it("leaves private copies out of the file inventory and restored history", async () => {
  await openSite({ ...definition, email: { from: "desk@site.example" } });
  const letter = {
    to: "asha@home.example",
    subject: "Your booking",
    parts: [{ text: "See you at noon." }],
    replyTo: null,
    unsubscribe: null,
    once: "booking",
    secret: false,
  };
  await askAsSite("email.send", letter, null);
  await settle();
  const [copy] = await rows("SELECT key FROM email_copies WHERE state = 'available'");
  const key = copy?.key;
  assert(typeof key === "string");
  const { rules } = await backupInfo();
  for (const query of rules.files)
    expect(await rows(query)).not.toContainEqual(expect.objectContaining({ key }));
  for (const table of rules.without) await rows(`DELETE FROM "${table}"`);
  expect(await rows("SELECT * FROM email_recipients")).toEqual([]);
  expect(await rows("SELECT * FROM email_copies")).toEqual([]);
  expect(await rows("SELECT * FROM email_discard")).toEqual([]);
  expect(await rows("SELECT state FROM email_attempts")).toEqual([{ state: "captured" }]);
  await advanceTo(Date.now() + 2 * 86_400_000);
  expect(await env.FILES.head(key)).toBeNull();
});

it("holds a staff retry and an accepted shipment for separate decisions after restore", async () => {
  await openSite({ ...definition, timeZone: "UTC" });
  const tomorrow = new Date(Date.now() + 86_400_000);
  await advanceTo(tomorrow.setUTCHours(9, 15, 0, 0));
  const owner = await openAsOwner();
  const unresolved = async () =>
    (await owner.call("attention.list", {})).filter((item) => item.failedJobs);
  const receive = async (parcel: string, wrong: string | null = null) => {
    const response = await askAsSite(
      "webhooks.received",
      {
        webhook: "arrived",
        id: parcel,
        body: { parcel },
        headers: {},
        wrong,
      },
      null,
    );
    expect(response.status).toBe(200);
  };
  await receive("tea", "Unknown parcel");
  await advanceTo(tomorrow.setUTCHours(11, 45));
  const [rejected] = await unresolved();
  assert.isDefined(rejected?.failedJobs);
  const tea = rejected.failedJobs.ids;
  await owner.call("jobs.run_again", { ids: tea });
  await receive("rice");

  const { rules } = await backupInfo();
  const { post } = await openDeployer();
  const batch = [
    {
      sql: "INSERT INTO pakshi_restores VALUES (?, ?, ?)",
      params: ["warehouse", Date.now(), Date.now()],
    },
    ...rules.afterwards.map((sql) => ({ sql })),
  ];
  expect((await post("/deploy/database", JSON.stringify({ batch }))).status).toBe(200);
  const delivered = async () => (await env.SITE.fetch("https://site/arrivals")).json();
  await receive("tea");
  await settle();
  expect(await delivered()).toEqual([]);
  const notices = await unresolved();
  expect(notices).toHaveLength(2);
  const retry = notices.find((item) => item.detail.includes("9:15"));
  const accepted = notices.find((item) => item.detail.includes("11:45"));
  assert.isDefined(retry?.failedJobs);
  assert.isDefined(accepted?.failedJobs);
  expect(retry.title).not.toBe(accepted.title);
  await expect(owner.call("jobs.dismiss", { ids: tea })).rejects.toMatchObject({
    code: "not_found",
  });
  await owner.call("jobs.dismiss", { ids: retry.failedJobs.ids });
  await owner.call("jobs.run_again", { ids: accepted.failedJobs.ids });
  await settle();
  expect(await delivered()).toEqual(["rice"]);
  await receive("tea");
  await receive("rice");
  await settle();
  expect(await delivered()).toEqual(["rice"]);
  expect(await unresolved()).toEqual([]);
});

const photoDigest = "d4e24d749a4fe2f161af2de913c0402b04e3ae287dafd0f9dbfa4a5c56c69285";
const photoUpload = `/deploy/file?key=files%2Fone&sha256=${photoDigest}`;

it("reports the stored photo on the first upload and after a lost reply", async () => {
  const { get, post, put } = await openDeployer();
  const receipt = { key: "files/one", bytes: 7, sha256: photoDigest };
  expect(await (await put(photoUpload, "a photo")).json()).toEqual(receipt);
  const version = (await env.FILES.head("files/one"))?.version;
  expect(await (await put(photoUpload, "a photo")).json()).toEqual(receipt);
  expect((await env.FILES.head("files/one"))?.version).toBe(version);
  expect(await (await get("/deploy/file?key=files%2Fone")).text()).toBe("a photo");
  expect((await get("/deploy/file?key=files%2Ftwo")).status).toBe(410);
  // Such a file would let whoever wrote it into a backup open the restored site.
  const planted = await put(
    `/deploy/file?key=pakshi%2Fdeployers%2F4102444800.abc&sha256=${photoDigest}`,
    "a photo",
  );
  expect(planted.status).toBe(422);
  const known = await post("/deploy/files/known", JSON.stringify(["files/one", "files/two"]));
  expect(await known.json()).toEqual([receipt]);
});

it("reports a conflicting file without replacing it or claiming the upload checksum", async () => {
  const { get, put } = await openDeployer();
  await env.FILES.put("files/one", "another");
  const stored = await put(photoUpload, "a photo");
  expect(await stored.json()).toEqual({ key: "files/one", bytes: 7, sha256: null });
  expect(await (await get("/deploy/file?key=files%2Fone")).text()).toBe("another");
});

it("rejects an upload whose bytes changed after the backup was checked", async () => {
  const { get, put } = await openDeployer();
  expect((await put(photoUpload, "a ph0to")).status).toBe(422);
  expect((await get("/deploy/file?key=files%2Fone")).status).toBe(410);
});

it("puts nothing online while a rewind isn't finished, which may still prepare releases", async () => {
  const { post } = await openDeployer();
  const activate = () => post("/deploy/activate", JSON.stringify({ release: 1 }));
  await rows("CREATE TABLE pakshi_rewinding (at INTEGER)");
  expect((await post("/deploy/prepare", JSON.stringify(definition))).status).toBe(200);
  const refused = await activate();
  expect(refused.status).toBe(422);
  expect(await refused.text()).toContain("npx pakshi rewind");
  await rows("DROP TABLE pakshi_rewinding");
  expect((await activate()).status).toBe(200);
});

it("prepares no release while a restore isn't finished", async () => {
  const { post } = await openDeployer();
  const prepare = () => post("/deploy/prepare", JSON.stringify(definition));
  await rows("CREATE TABLE pakshi_restoring (id TEXT, step INTEGER)");
  const refused = await prepare();
  expect(refused.status).toBe(422);
  expect(await refused.text()).toContain("npx pakshi restore");
  await rows("DROP TABLE pakshi_restoring");
  expect((await prepare()).status).toBe(200);
});

it("lets only the release prepared after a restore answer before it goes live", async () => {
  const { post } = await openDeployer();
  const prepare = () => post("/deploy/prepare", JSON.stringify(definition));
  const activate = (release: number) => post("/deploy/activate", JSON.stringify({ release }));
  const page = (props: Door) =>
    exports.default({ props }).fetch(new Request("https://site.example" + whichReleasePath));
  await prepare();
  await activate(1);
  await prepare();
  await rows("CREATE TABLE pakshi_restored (id TEXT NOT NULL)");
  await prepare();
  expect((await page({ door: "site" })).status).toBe(503);
  expect((await page({ door: "site", release: 1 })).status).toBe(503);
  expect((await page({ door: "site", release: 2 })).status).toBe(503);
  expect((await page({ door: "preview", release: 3 })).status).toBe(503);
  const candidate = await page({ door: "site", release: 3 });
  expect(candidate.status).toBe(200);
  expect(await candidate.json()).toEqual({ release: 3 });
  await activate(3);
  expect((await page({ door: "site" })).status).toBe(200);
});

it("lets a restore go on after it stopped, and closes the site to its key once it is live", async () => {
  const { post } = await openDeployer();
  const prepare = () => post("/deploy/prepare", JSON.stringify(definition));
  const activate = (release: number) => post("/deploy/activate", JSON.stringify({ release }));
  await prepare();
  await activate(1);
  await rows("CREATE TABLE pakshi_restored (id TEXT)");
  const { key: forRestore, file } = await newDeployerKey(Date.now(), "restore");
  await env.FILES.put(file, "");
  const goOn = async () => {
    const { post: ask, put } = withKey(forRestore);
    const batch = [{ sql: "SELECT id FROM pakshi_restores" }];
    const answers = [
      await ask("/deploy/database", JSON.stringify({ batch })),
      await put(photoUpload, "a photo"),
    ];
    return answers.map(({ status }) => status);
  };
  await prepare();
  expect(await goOn()).toEqual([200, 200]);
  await activate(2);
  // A rewind adds such a row, and it is newer than the release.
  await rows("INSERT INTO pakshi_restores VALUES ('a rewind', 1, ?)", Date.now() + 60_000);
  expect(await goOn()).toEqual([422, 422]);
});

it("rechecks restored bookings even when the release numbers are unchanged", async () => {
  const bookings = (optional: boolean) =>
    ({
      ...definition,
      collections: { bookings: { made: "records", fields: { venue: { kind: "text", optional } } } },
    }) as const;
  await openSite(bookings(true));
  const { post } = await openDeployer();
  const prepared = await post("/deploy/prepare", JSON.stringify(bookings(false)));
  const { release } = await prepared.json<{ release: number }>();
  const { rules } = await backupInfo();
  await rows(`INSERT INTO records_bookings (id, version, created_at, updated_at)
      VALUES ('old', 'v', 1, 1)`);
  for (const table of rules.without) await rows(`DELETE FROM "${table}"`);
  await rows("INSERT INTO pakshi_restores VALUES ('a rewind', 1, 2)");
  const result = await post("/deploy/activate", JSON.stringify({ release }));
  expect(result.status).toBe(422);
  expect(await result.text()).toContain("bookings.venue");
});
