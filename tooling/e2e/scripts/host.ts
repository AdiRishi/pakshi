/**
 * node tooling/e2e/scripts/host.ts <zone> <Studio owner email>
 * Build the CLI and run its prepack script first.
 * Besides the permissions in docs/host.mdx, the token must be able to edit SSL and Certificates.
 * Use a test mailbox you control. Paste the emailed invitation into stdin when prompted.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { access, mkdir, mkdtempDisposable, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as wait } from "node:timers/promises";

import type { CloudflareOpContext } from "@distilled.cloud/cloudflare";
import * as Dns from "@distilled.cloud/cloudflare/dns";
import * as Email from "@distilled.cloud/cloudflare/email-sending";
import * as Kv from "@distilled.cloud/cloudflare/kv";
import { listBuckets } from "@distilled.cloud/cloudflare/r2";
import { deleteCertificatePack, listCertificatePacks } from "@distilled.cloud/cloudflare/ssl";
import { listWidgets } from "@distilled.cloud/cloudflare/turnstile";
import * as Artifacts from "@distilled.cloud/cloudflare/unstable/artifacts";
import * as Secrets from "@distilled.cloud/cloudflare/unstable/secrets_store";
import * as Workers from "@distilled.cloud/cloudflare/workers";
import * as Platforms from "@distilled.cloud/cloudflare/workers-for-platforms";
import { deleteWorkflow, getWorkflow } from "@distilled.cloud/cloudflare/workflows";
import { listZones } from "@distilled.cloud/cloudflare/zones";
import { chromium, expect, type Page } from "@playwright/test";
import { isEmailAddress } from "@repo/definition/values";
import {
  Account,
  AccountId,
  Cloudflare,
  Credentials,
  findWorker,
  Hostname,
  listLiveVersions,
} from "@repo/deploy";
import {
  type ApiCall,
  call,
  CloudflareError,
  deleteBucket,
  orNull,
  retireWidget,
} from "@repo/deploy/shared";
import { createStaffClient } from "@repo/staff-client";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { installStarter } from "./copy-site.ts";
import { createOrganization, createSite, nominateStudioOwner } from "./organization.ts";

const accountId = Schema.decodeUnknownSync(AccountId)(process.env.CLOUDFLARE_ACCOUNT_ID);
const token = process.env.CLOUDFLARE_API_TOKEN;
const zone = Schema.decodeUnknownSync(Hostname)(process.argv[2]);
const nominee = process.argv[3]?.trim().toLowerCase() ?? "";
assert(isEmailAddress(nominee), "Give the email address of the first Studio owner.");
assert(token, "Set CLOUDFLARE_API_TOKEN.");
const root = resolve(import.meta.dirname, "../../..");
const cli = join(root, "apps/cli/dist/index.js");
await access(join(root, "apps/cli/dist/hosted/site/definition.json"));
const prefix = "pakshitry" + crypto.randomUUID().slice(0, 8);
const domain = `${prefix}.${zone}`;
const website = `https://pakshi.${domain}`;
const site = "lake";
const copy = "hills";
const home = `https://${site}.${domain}`;
const studio = `https://${site}--studio.${domain}`;
const password = crypto.randomUUID();
const administrator = `ada@${prefix}.example`;
const organization = "Lake House";
const copyHome = `https://${copy}.${domain}`;
const copyStudio = `https://${copy}--studio.${domain}`;

await using runtime = ManagedRuntime.make(
  Cloudflare.layer.pipe(
    Layer.provide(Layer.succeed(Credentials, { token: Effect.succeed(Redacted.make(token)) })),
    Layer.provide(FetchHttpClient.layer),
    Layer.merge(Layer.succeed(Account, { id: accountId })),
  ),
);
const Id = Schema.Struct({ id: Schema.String });
const list = <A>(
  operation: Effect.Effect<{ readonly result: unknown }, Error, CloudflareOpContext>,
  item: Schema.Codec<A, unknown>,
  permission: ApiCall<unknown>["permission"] = "Workers Scripts: Edit",
) =>
  runtime
    .runPromise(
      orNull(
        call({
          doing: "list trial resources",
          permission,
          operation: Effect.map(operation, (page) => page.result),
          answer: Schema.Array(item),
        }),
      ),
    )
    .then((items) => items ?? []);
const remove = (operation: Effect.Effect<unknown, Error, CloudflareOpContext>) =>
  runtime.runPromise(
    orNull(
      call({
        operation,
        doing: "delete trial resources",
        permission: "Workers Scripts: Edit",
        answer: Schema.Unknown,
      }),
    ),
  );
const exists = async (operation: Effect.Effect<unknown, Error, CloudflareOpContext>) =>
  (await runtime.runPromise(
    orNull(
      call({
        operation,
        doing: "look for trial resources",
        permission: "Workers Scripts: Edit",
        answer: Schema.Unknown,
      }),
    ),
  )) !== null;
const [found] = await list(listZones({ name: zone, account: { id: accountId } }), Id);
assert(found, "The zone must belong to the account.");
const zoneId = found.id;
const edge = `${prefix}-edge`;
const outbound = `${prefix}-outbound`;
const web = `${prefix}-website`;
const stateWorker = `pakshi-host-${prefix}-state`;
const workers = [web, web + "-runtime", edge, prefix + "-engine"];
const workflows = [web, prefix].flatMap((name) => [name + "-workflows", name + "-backups"]);
const spaces = ["sites", "site-candidates", "previews", "runtimes"].map((of) => `${prefix}-${of}`);
const sources = { accountId, namespace: prefix };
const isTrial = (host: string) => host.endsWith("." + domain);

const named = Schema.Struct({ id: Schema.String, name: Schema.String });
const routes = async () =>
  (
    await list(
      Workers.listRoutes({ zoneId }),
      Schema.Struct({ id: Schema.String, pattern: Schema.String }),
    )
  ).filter(({ pattern }) => pattern.endsWith(`.${domain}/*`));
const workerDomains = async () =>
  (
    await list(
      Workers.listDomains({ accountId, zoneId }),
      Schema.Struct({
        id: Schema.String,
        hostname: Schema.String,
        service: Schema.String,
        certId: Schema.optional(Schema.NullOr(Schema.String)),
      }),
    )
  ).filter(({ hostname }) => isTrial(hostname));
const mail = async () =>
  (
    await list(
      Email.listSubdomains({ zoneId }),
      Schema.Struct({ tag: Schema.String, name: Schema.String }),
    )
  ).filter(({ name }) => isTrial(name));
const dns = async () =>
  (
    await list(Dns.listRecords({ zoneId, name: { endswith: domain }, perPage: 1000 }), named)
  ).filter(({ name }) => isTrial(name));
const directories = async () =>
  (
    await list(
      Kv.listNamespaces({ accountId, perPage: 1000 }),
      Schema.Struct({ id: Schema.String, title: Schema.String }),
    )
  ).filter(({ title }) => title === prefix + "-directory");
const bucketNames = async () =>
  (
    await runtime.runPromise(
      call({
        operation: listBuckets({ accountId, nameContains: prefix }),
        doing: "list trial buckets",
        permission: "Workers R2 Storage: Edit",
        answer: Schema.Struct({ buckets: Schema.Array(Schema.Struct({ name: Schema.String })) }),
      }),
    )
  ).buckets.filter(({ name }) => name.startsWith(prefix + "-"));

const secretSuffix = stateWorker.replaceAll("-", "_");

async function stateSecrets() {
  const [store] = await list(Secrets.listStores({ accountId }), Id);
  if (!store) return [];
  const storeId = store.id;
  const secrets = await list(
    Secrets.listSecrets({ accountId, storeId, search: secretSuffix }),
    named,
  );
  return secrets
    .filter(
      ({ name }) =>
        name === `AlchemyStateStoreToken_${secretSuffix}` ||
        name === `AlchemyStateStoreEncryptionKey_${secretSuffix}`,
    )
    .map(({ id, name }) => ({ name, secret: { accountId, storeId, secretId: id } }));
}

/** The console has a widget of its own, and its sites share another. */
async function widgets() {
  const found = await list(
    listWidgets({ accountId, filter: `name:${prefix}` }),
    Schema.Struct({ name: Schema.String, sitekey: Schema.String }),
    "Turnstile: Edit",
  );
  return found.filter(({ name }) => name === `pakshi:${web}` || name === `${prefix}-sites`);
}

async function certificatePacks() {
  const perPage = 50;
  const all = [];
  for (let page = 1; ; page++) {
    const found = await list(
      listCertificatePacks({ zoneId, status: "all", page, perPage }),
      Schema.Struct({
        id: Schema.String,
        hosts: Schema.Array(Schema.String),
        status: Schema.String,
      }),
      "SSL and Certificates: Edit",
    );
    all.push(...found);
    if (found.length < perPage) return all;
  }
}

/** Everything that the cleanup would delete. */
async function findExisting() {
  const taken: string[] = [];
  for (const { pattern } of await routes()) taken.push(`route ${pattern}`);
  for (const { hostname } of await workerDomains()) taken.push(`Worker domain ${hostname}`);
  for (const { name } of await mail()) taken.push(`sending domain ${name}`);
  for (const { name } of await dns()) taken.push(`DNS record ${name}`);
  for (const name of [...workers, outbound, stateWorker])
    if (await runtime.runPromise(findWorker(name))) taken.push(`Worker ${name}`);
  for (const workflowName of workflows)
    if (await exists(getWorkflow({ accountId, workflowName })))
      taken.push(`workflow ${workflowName}`);
  for (const { name } of await widgets()) taken.push(`Turnstile widget ${name}`);
  for (const dispatchNamespace of spaces)
    if (await exists(Platforms.getDispatchNamespace({ accountId, dispatchNamespace })))
      taken.push(`dispatch namespace ${dispatchNamespace}`);
  if (await exists(Artifacts.getNamespace(sources))) taken.push(`source namespace ${prefix}`);
  for (const { name } of await bucketNames()) taken.push(`bucket ${name}`);
  for (const { title } of await directories()) taken.push(`KV namespace ${title}`);
  for (const { name } of await stateSecrets()) taken.push(`secret ${name}`);
  for (const { id, hosts } of await certificatePacks())
    if (hosts.some(isTrial)) taken.push(`certificate pack ${id}`);
  return taken;
}

const existing = await findExisting();
assert(!existing.length, `Nothing was changed. The account already has ${existing.join(", ")}.`);

/** The certificate that Cloudflare names for each Worker domain. Kept for a repeated cleanup. */
const issued = new Map<string, string>();

/**
 * Cloudflare keeps the pack of a Worker domain after the domain is gone. The pack usually names the
 * zone's apex too, and then somebody has to decide about it.
 */
async function cleanCertificates() {
  const packs = await certificatePacks();
  for (const { id, hosts, status } of packs) {
    if (!hosts.some(isTrial) || ["deleted", "pending_deletion", "pending_cleanup"].includes(status))
      continue;
    if (hosts.every(isTrial))
      await remove(deleteCertificatePack({ zoneId, certificatePackId: id }));
    else
      console.warn(
        `Left certificate pack ${id} in place, because it also covers names outside the trial: ${hosts.join(", ")}.`,
      );
  }
  for (const [hostname, id] of issued)
    if (!packs.some((pack) => pack.id === id))
      console.warn(`No certificate pack has the ID ${id}, which ${hostname} had. Check for it.`);
}

async function clean() {
  console.info("Removing", prefix);
  for (const { id } of await routes()) await remove(Workers.deleteRoute({ zoneId, routeId: id }));
  for (const { id, hostname, service, certId } of await workerDomains())
    if (service === web || service === edge) {
      if (certId) issued.set(hostname, certId);
      await remove(Workers.deleteDomain({ accountId, domainId: id }));
    }
  for (const { tag } of await mail())
    await remove(Email.deleteSubdomain({ zoneId, subdomainId: tag }));
  for (const { id } of await dns()) await remove(Dns.deleteRecord({ zoneId, dnsRecordId: id }));
  for (const workflowName of workflows) await remove(deleteWorkflow({ accountId, workflowName }));
  for (const workerId of workers)
    await remove(Workers.deleteWorker({ accountId, workerId, force: true }));
  for (const { name, sitekey } of await widgets())
    await runtime.runPromise(retireWidget(name, sitekey));
  for (const dispatchNamespace of spaces) {
    const space = { accountId, dispatchNamespace };
    for (const { id } of await list(Platforms.listDispatchNamespaceScripts(space), Id))
      await remove(
        Platforms.deleteDispatchNamespaceScript({ ...space, scriptName: id, force: true }),
      );
    await remove(Platforms.deleteDispatchNamespace(space));
  }
  for (const { name } of await list(
    Artifacts.listNamespaceRepos(sources),
    Schema.Struct({ name: Schema.String }),
  ))
    await remove(Artifacts.deleteNamespaceRepo({ ...sources, name }));
  await remove(Artifacts.deleteNamespace(sources));
  for (const { name } of await bucketNames())
    assert(await runtime.runPromise(deleteBucket(name, "2 minutes")));
  for (const { id } of await directories()) {
    const worker = await runtime.runPromise(findWorker(outbound));
    if (worker) {
      assert(worker.tags.includes(`pakshi:outbound:${id}`));
      await remove(Workers.deleteWorker({ accountId, workerId: outbound }));
    }
    await remove(Kv.deleteNamespace({ accountId, namespaceId: id }));
  }
  await remove(Workers.deleteWorker({ accountId, workerId: stateWorker, force: true }));
  for (const { secret } of await stateSecrets()) await remove(Secrets.deleteSecret(secret));
  await cleanCertificates();
  assert.equal(await runtime.runPromise(findWorker(outbound)), null);
  assert.deepEqual(await bucketNames(), []);
  assert.deepEqual(await widgets(), []);
  assert.deepEqual(await mail(), []);
  assert.deepEqual(await dns(), []);
}

await using temp = await mkdtempDisposable(join(tmpdir(), "host-"));
const folder = join(temp.path, "site");
await installStarter(root, folder);
const definition = "src/site.ts";
const starter = await readFile(join(folder, definition), "utf8");
const source = starter.replace(
  'name: "My site",',
  `name: "Lake House", email: { from: "Lake House <lake@mail.${domain}>" },`,
);
assert.notEqual(source, starter, "Could not configure email in the starter.");
await writeFile(join(folder, definition), source);
const command = async (args: string[], input = "", interrupt = false) => {
  console.info(interrupt ? "Stopping the update after the engine" : `Running pakshi ${args[0]}`);
  const child = spawn(process.execPath, [cli, ...args, "--json"], {
    cwd: folder,
    detached: interrupt,
    env: {
      ...process.env,
      PAKSHI_CLOUD: undefined,
      PAKSHI_DEPLOY_KEY: undefined,
      XDG_CONFIG_HOME: temp.path,
      TMPDIR: temp.path,
      CLOUDFLARE_API_TOKEN: args[0] === "host" ? token : undefined,
    },
  });
  let output = "",
    progress = "";
  child.stdout.on("data", (chunk) => {
    output += chunk;
  });
  child.stderr.on("data", (chunk) => {
    progress += chunk;
    if (interrupt && child.pid && progress.includes("Publishing the edge")) {
      // Stop the installer along with the CLI.
      process.kill(-child.pid, "SIGKILL");
    }
  });
  child.stdin.end(input);
  const code = await new Promise<number | null>((done, fail) => {
    child.on("close", done);
    child.on("error", fail);
  });
  assert(!output.includes(token) && !progress.includes(token), "The command printed the token");
  if (interrupt && child.signalCode === "SIGKILL") return {};
  if (code !== 0) throw new Error(`pakshi ${args[0]} failed with exit code ${code}.`);
  assert(!interrupt, "The update finished before it could be interrupted.");
  const answer = Schema.decodeOption(Schema.fromJsonString(Schema.JsonObject))(output);
  assert(answer._tag === "Some", `pakshi ${args[0]} did not return a JSON object.`);
  return answer.value;
};
const host = ["host", "--name", prefix];

async function readInvitation() {
  using lines = createInterface({
    input: process.stdin,
    terminal: process.stdin.isTTY,
    signal: AbortSignal.timeout(10 * 60_000),
  });
  console.info("Paste the Studio invitation link from the test mailbox. Input is hidden.");
  for await (const line of lines) {
    const link = line.trim();
    const invitation = studio + "/studio/invitation#";
    assert(
      link.startsWith(invitation) && link.length > invitation.length,
      "Expected this site's Studio invitation.",
    );
    return link;
  }
  throw new Error("No Studio invitation received.");
}

async function pull(name: string) {
  const destination = join(temp.path, name);
  const pulled = await command(["pull", name, destination]);
  assert.equal(pulled.isLive, true);
  assert.equal(await readFile(join(destination, definition), "utf8"), source);
  assert.deepEqual(JSON.parse(await readFile(join(destination, "pakshi.json"), "utf8")), {
    origin: website,
    cloud: name,
  });
  return pulled;
}

async function check() {
  console.info("Installing", prefix, "in", accountId);
  const installed = await command(
    [...host, "--traffic", "observe"],
    [domain, organization, `${prefix}.example`, administrator, prefix, ""].join("\n"),
  );
  assert.equal(installed.address, website);
  // Universal SSL covers one level. A trial inside a shared zone needs certificates one level lower.
  for (const project of [site, copy]) {
    for (const name of [project, project + "--studio"]) {
      await runtime.runPromise(
        call({
          doing: "request a certificate for the trial",
          permission: "Workers Scripts: Edit",
          operation: Workers.updateDomain({
            accountId,
            hostname: `${name}.${domain}`,
            service: edge,
            environment: "production",
          }),
          answer: Id,
        }),
      );
    }
  }
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const make = async (name: string, permissions: readonly string[]) => {
      await page.goto(website + "/sites/new");
      await createSite(page, name, "Australia, New Zealand and the Pacific", [
        "Deploy to production",
        "Download the source code",
        ...permissions,
      ]);
      await writeFile(join(folder, "pakshi.json"), JSON.stringify({ origin: website }));
    };
    await page.goto(Schema.decodeUnknownSync(Schema.String)(installed.file));
    await page.getByRole("link").click();
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("link", { name: "Installation" })).toBeVisible({ timeout: 30000 });
    await page.goto(website + "/organizations");
    await createOrganization(page, organization);
    const organizationPage = page.url();
    await make(site, ["Import data", "Copy all data"]);
    const login = await command(["login"]);
    await page.goto(Schema.decodeUnknownSync(Schema.String)(login.url));
    await page.getByRole("button", { name: "Allow access and show the code" }).click();
    const connected = await command(["login", await page.locator("p output").innerText()]);
    assert.equal(connected.email, administrator);
    assert.deepEqual(await command(["link", site]), { origin: website, cloud: site });
    for (const url of [home, studio, copyHome, copyStudio])
      await expect
        .poll(
          () =>
            fetch(url).then(
              () => true,
              () => false,
            ),
          { timeout: 360000, intervals: [5000] },
        )
        .toBe(true);
    const deployed = await command(["deploy"]);
    assert.equal(deployed.address, home);
    assert.equal(deployed.studio, studio);
    assert(!Object.hasOwn(deployed, "ownerLink"), "Deploy returned a private Studio link.");
    assert.equal(deployed.sourceProblem, null);
    assert(typeof deployed.commit === "string");
    assert.equal((await pull(site)).commit, deployed.commit);
    await page.goto(studio);
    await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
    const content = join(temp.path, "content");
    await mkdir(content);
    const headline = "Summer at the lake";
    await writeFile(join(content, "home.json"), JSON.stringify({ fields: { headline } }));
    await command(["import", "home", content]);
    const beforeApproval = await fetch(home);
    assert(beforeApproval.ok);
    const publicPage = await beforeApproval.text();
    assert(publicPage.includes("<h1>Welcome</h1>"));
    assert(!publicPage.includes(headline), "Visitors saw the imported draft before approval.");
    const online = async (url: string) => {
      const response = await fetch(url);
      assert(
        response.ok && (await response.text()).includes(headline),
        `The saved headline is missing at ${url}`,
      );
    };
    await page.goto(organizationPage);
    await nominateStudioOwner(page, site, nominee);
    await expect(page.getByText(`The invitation for ${nominee} is queued`)).toBeVisible();

    const staff = await browser.newPage();
    await staff.goto(await readInvitation());
    await expect(staff.getByLabel("Email", { exact: true })).toHaveValue(nominee);
    await staff.getByLabel("Your name").fill("Mei");
    await staff.getByLabel("Choose a password").fill(password);
    await staff.getByRole("button", { name: "Get started" }).click();
    await expect(staff.getByRole("navigation", { name: "Menu" })).toBeVisible();
    for (const [session, url, name] of [
      [staff, studio, "__Host-pakshi-staff."],
      [page, website, "__Host-pakshi-session"],
    ] as const)
      assert(
        (await session.context().cookies(url)).some(
          (cookie) =>
            cookie.name.startsWith(name) &&
            cookie.secure &&
            cookie.domain === new URL(url).hostname,
        ),
        `Missing secure cookie for ${url}`,
      );

    const ownerAt = async (address: string) => {
      const client = createStaffClient({
        send: async (path, { body }) => {
          assert(typeof body === "string");
          const response = await staff.request.post(address + path, {
            headers: { Origin: address },
            data: body,
          });
          return new Response(await response.text(), { status: response.status() });
        },
      });
      const me = await client.call("staff.me", {});
      assert.equal(me.email, nominee);
      assert.equal(me.role.id, "owner");
      return client;
    };
    const owner = await ownerAt(studio);
    const entry = { collection: "home", id: "home" };
    const { state, languages } = await owner.call("content.open", entry);
    assert(state);
    assert.equal(languages[0]?.values["headline"], headline);
    await owner.call("content.publish", {
      ...entry,
      revision: state.revision,
      languages: ["en-GB"],
    });
    await online(home);

    const backup = join(temp.path, "backup");
    await command(["backup", backup]);
    const release = async () =>
      Schema.decodeUnknownSync(Schema.Struct({ release: Schema.Int }))(
        await (await fetch(website + "/pakshi/release")).json(),
      ).release;
    const current = async (name: string) => (await runtime.runPromise(listLiveVersions(name)))[0];
    const firstEdge = await current(edge);
    const firstOutbound = await current(outbound);
    assert(firstEdge && firstOutbound, "The edge and preview outbound Workers must be live.");
    const before = await release();
    await command(host, "", true);
    assert(await current(prefix + "-engine"));
    assert.equal(await current(edge), firstEdge);
    assert.equal(await current(outbound), firstOutbound);
    assert.equal(await release(), before);
    await online(home);
    const resumed = await command(host);
    assert.equal(resumed.address, website);
    assert(await current(edge));
    assert.equal(await current(outbound), firstOutbound);
    assert.equal(await release(), before);
    await online(home);
    await make(copy, ["Restore a backup"]);
    assert.deepEqual(await command(["link", copy]), { origin: website, cloud: copy });
    const restored = await command(["restore", backup]);
    assert.equal(restored.address, copyHome);
    assert.deepEqual(restored.missing, []);
    assert.equal(restored.sourceProblem, null);
    assert.equal((await pull(copy)).release, restored.release);
    await online(copyHome);
    await page.goto(organizationPage);
    await nominateStudioOwner(page, copy, nominee);
    await expect(page.getByText("The first setup of this Studio is closed")).toBeVisible();
    await staff.goto(copyStudio);
    await staff.getByLabel("Email", { exact: true }).fill(nominee);
    await staff.getByLabel("Password", { exact: true }).fill(password);
    await staff.getByRole("button", { name: "Sign in" }).click();
    await expect(staff.getByRole("navigation", { name: "Menu" })).toBeVisible();
    await ownerAt(copyStudio);
    await page.goto(copyHome);
    await refused(page, website + "/people");
    await staff.goto(copyHome);
    await refused(staff, studio + "/staff/call");
  } finally {
    await browser.close();
  }
}

async function refused(page: Page, url: string) {
  const response = page.waitForResponse(url);
  await page.evaluate(async (address) => {
    await fetch(address, { method: "POST", mode: "no-cors", credentials: "include" });
  }, url);
  assert.equal((await response).status(), 403);
}

try {
  await check();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(
    message
      .replaceAll(token, "[hidden]")
      .replaceAll(password, "[hidden]")
      .replaceAll(/(https?:\/\/[^\s?#]+)[?#]\S+/gu, "$1[hidden]"),
  );
  process.exitCode = 1;
}

for (let attempt = 0; ; attempt++) {
  try {
    await clean();
    break;
  } catch (error) {
    if (!(error instanceof CloudflareError) || error.status !== 429 || attempt >= 5) throw error;
    console.info("Cloudflare limited requests. Trying cleanup again in a minute.");
    await wait(60_000);
  }
}
