/** node tooling/e2e/scripts/host.ts <zone> <previous CLI's index.js> */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtempDisposable, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

import type { CloudflareOpContext } from "@distilled.cloud/cloudflare";
import * as Dns from "@distilled.cloud/cloudflare/dns";
import * as Email from "@distilled.cloud/cloudflare/email-sending";
import * as Kv from "@distilled.cloud/cloudflare/kv";
import { listBuckets } from "@distilled.cloud/cloudflare/r2";
import * as Artifacts from "@distilled.cloud/cloudflare/unstable/artifacts";
import * as Secrets from "@distilled.cloud/cloudflare/unstable/secrets_store";
import * as Workers from "@distilled.cloud/cloudflare/workers";
import * as Platforms from "@distilled.cloud/cloudflare/workers-for-platforms";
import { deleteWorkflow } from "@distilled.cloud/cloudflare/workflows";
import { listZones } from "@distilled.cloud/cloudflare/zones";
import { chromium, expect, type Page } from "@playwright/test";
import {
  Account,
  AccountId,
  Cloudflare,
  Credentials,
  findWorker,
  Hostname,
  listLiveVersions,
} from "@repo/deploy";
import { call, CloudflareError, deleteBucket, orNull } from "@repo/deploy/shared";
import { createStaffClient } from "@repo/staff-client";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { installStarter } from "./copy-site.ts";
import { createOrganization } from "./organization.ts";

const accountId = Schema.decodeUnknownSync(AccountId)(process.env.CLOUDFLARE_ACCOUNT_ID);
const token = process.env.CLOUDFLARE_API_TOKEN;
const zone = Schema.decodeUnknownSync(Hostname)(process.argv[2]);
const previous = Schema.decodeUnknownSync(Schema.NonEmptyString)(process.argv[3]);
assert(token, "Set CLOUDFLARE_API_TOKEN.");
const root = resolve(import.meta.dirname, "../../..");
const cli = join(root, "apps/cli/dist/index.js");
const prefix = "pakshitry" + crypto.randomUUID().slice(0, 8);
const domain = `${prefix}.${zone}`;
const website = `https://pakshi.${domain}`;
const site = "lake";
const copy = "hills";
const home = `https://${site}.${domain}`;
const studio = `https://${site}--studio.${domain}`;
const email = `ada@${prefix}.example`;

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
) =>
  runtime
    .runPromise(
      orNull(
        call({
          doing: "list trial resources",
          permission: "Workers Scripts: Edit",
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
const [found] = await list(listZones({ name: zone, account: { id: accountId } }), Id);
assert(found, "The zone must belong to the account.");
const zoneId = found.id;
const edge = `${prefix}-edge`;
const outbound = `${prefix}-outbound`;
const web = `${prefix}-website`;
const named = Schema.Struct({ id: Schema.String, name: Schema.String });
const mail = () => list(Email.listSubdomains({ zoneId }), named);
const dns = () =>
  list(Dns.listRecords({ zoneId, name: { endswith: domain }, perPage: 1000 }), named);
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

const stateWorker = `pakshi-host-${prefix}-state`;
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
    .map(({ id }) => ({ accountId, storeId, secretId: id }));
}

assert.equal(await runtime.runPromise(findWorker(stateWorker)), null);
assert.deepEqual(await stateSecrets(), []);

async function clean() {
  console.info("Removing", prefix);
  for (const { id, pattern } of await list(
    Workers.listRoutes({ zoneId }),
    Schema.Struct({ id: Schema.String, pattern: Schema.String }),
  ))
    if (pattern.endsWith(`.${domain}/*`))
      await remove(Workers.deleteRoute({ zoneId, routeId: id }));
  for (const service of [web, edge])
    for (const { id, hostname } of await list(
      Workers.listDomains({ accountId, service }),
      Schema.Struct({ id: Schema.String, hostname: Schema.String }),
    ))
      if (hostname.endsWith(`.${domain}`))
        await remove(Workers.deleteDomain({ accountId, domainId: id }));
  for (const { id, name } of await mail())
    if (name === `mail.${domain}`) await remove(Email.deleteSubdomain({ zoneId, subdomainId: id }));
  for (const { id, name } of await dns())
    if (name.endsWith(`.${domain}`)) await remove(Dns.deleteRecord({ zoneId, dnsRecordId: id }));
  for (const workflowName of [
    web + "-workflows",
    web + "-backups",
    prefix + "-workflows",
    prefix + "-backups",
  ])
    await remove(deleteWorkflow({ accountId, workflowName }));
  for (const workerId of [web, web + "-runtime", edge, prefix + "-engine"])
    await remove(Workers.deleteWorker({ accountId, workerId, force: true }));
  for (const suffix of ["sites", "site-candidates", "previews", "runtimes"]) {
    const space = { accountId, dispatchNamespace: prefix + "-" + suffix };
    for (const { id } of await list(Platforms.listDispatchNamespaceScripts(space), Id))
      await remove(
        Platforms.deleteDispatchNamespaceScript({ ...space, scriptName: id, force: true }),
      );
    await remove(Platforms.deleteDispatchNamespace(space));
  }
  const source = { accountId, namespace: prefix };
  for (const { name } of await list(
    Artifacts.listNamespaceRepos(source),
    Schema.Struct({ name: Schema.String }),
  ))
    await remove(Artifacts.deleteNamespaceRepo({ ...source, name }));
  await remove(Artifacts.deleteNamespace(source));
  for (const { name } of await bucketNames())
    assert(await runtime.runPromise(deleteBucket(name, "2 minutes")));
  for (const { id, title } of await list(
    Kv.listNamespaces({ accountId, perPage: 1000 }),
    Schema.Struct({ id: Schema.String, title: Schema.String }),
  ))
    if (title === prefix + "-directory") {
      const worker = await runtime.runPromise(findWorker(outbound));
      if (worker) {
        assert(worker.tags.includes(`pakshi:outbound:${id}`));
        await remove(Workers.deleteWorker({ accountId, workerId: outbound }));
      }
      await remove(Kv.deleteNamespace({ accountId, namespaceId: id }));
    }
  await remove(Workers.deleteWorker({ accountId, workerId: stateWorker, force: true }));
  for (const secret of await stateSecrets()) await remove(Secrets.deleteSecret(secret));
  assert.equal(await runtime.runPromise(findWorker(outbound)), null);
  assert.equal((await bucketNames()).length, 0);
  assert(!(await mail()).some((record) => record.name.endsWith("." + domain)));
  assert(!(await dns()).some((record) => record.name.endsWith("." + domain)));
}

await using temp = await mkdtempDisposable(join(tmpdir(), "host-"));
const folder = join(temp.path, "site");
await installStarter(root, folder);
const command = async (args: string[], input = "", program = cli, interrupt = false) => {
  console.info(interrupt ? "Stopping the update after the engine" : `Running pakshi ${args[0]}`);
  const child = spawn(process.execPath, [program, ...args, "--json"], {
    cwd: folder,
    detached: interrupt,
    env: {
      ...process.env,
      PAKSHI_CLOUD: website,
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
  if (code !== 0)
    throw new Error(`${args[0]} failed. ${progress.slice(-500)} ${output.slice(-400)}`);
  assert(!interrupt, "The update finished before it could be interrupted.");
  return Schema.decodeSync(Schema.fromJsonString(Schema.JsonObject))(output);
};
const host = ["host", "--name", prefix];

async function check() {
  console.info("Installing", prefix, "in", accountId);
  const installed = await command(
    host,
    [domain, "Lake House", "example.org", email, prefix, ""].join("\n"),
    resolve(previous),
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
    const context = await browser.newContext();
    const page = await context.newPage();
    const make = async (name: string) => {
      await page.goto(website + "/sites/new");
      await page.getByLabel("Name").fill(name);
      await page.getByRole("button", { name: "Make the site" }).click();
      await expect(page.getByText("Not online yet")).toBeVisible({ timeout: 30000 });
      await writeFile(join(folder, "pakshi.json"), JSON.stringify({ cloud: name }));
    };
    await page.goto(Schema.decodeUnknownSync(Schema.String)(installed.file));
    await page.getByRole("link").click();
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("link", { name: "Installation" })).toBeVisible({ timeout: 30000 });
    await page.goto(website + "/organizations");
    await createOrganization(page, "Lake House");
    await make(site);
    const login = await command(["login"]);
    await page.goto(Schema.decodeUnknownSync(Schema.String)(login.url));
    await page.getByRole("button", { name: "Allow access and show the code" }).click();
    await command(["login", await page.locator("p output").innerText()]);
    for (const url of [
      home,
      studio,
      `https://${copy}.${domain}`,
      `https://${copy}--studio.${domain}`,
    ])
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
    assert.equal(deployed.sourceProblem, null);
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
    assert(typeof deployed.ownerLink === "string");
    await page.goto(deployed.ownerLink);
    await page.getByLabel("Your name").fill("Ada");
    await page.getByLabel("Choose a password").fill(crypto.randomUUID());
    await page.getByRole("button", { name: "Get started" }).click();
    for (const [url, name] of [
      [studio, "__Host-pakshi-staff."],
      [website, "__Host-pakshi-session"],
    ] as const)
      await expect
        .poll(async () =>
          (await context.cookies(url)).some(
            (cookie) =>
              cookie.name.startsWith(name) &&
              cookie.secure &&
              cookie.domain === new URL(url).hostname,
          ),
        )
        .toBe(true);

    const owner = createStaffClient({
      send: async (path, { body }) => {
        assert(typeof body === "string");
        const response = await context.request.post(studio + path, {
          headers: { Origin: studio },
          data: body,
        });
        return new Response(await response.text(), { status: response.status() });
      },
    });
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
    const engine = prefix + "-engine";
    const firstEngine = await current(engine);
    const firstEdge = await current(edge);
    const firstOutbound = await current(outbound);
    assert(firstOutbound, "Install with a CLI that has a private preview outbound Worker.");
    const before = await release();
    await command(host, "", cli, true);
    assert.notEqual(await current(engine), firstEngine);
    assert.equal(await current(edge), firstEdge);
    assert.equal(await current(outbound), firstOutbound);
    assert.equal(await release(), before);
    await online(home);
    await command(host);
    assert.notEqual(await current(edge), firstEdge);
    assert.equal(await current(outbound), firstOutbound);
    assert((await release()) > before);
    await online(home);
    await make(copy);
    const restored = await command(["restore", backup]);
    assert.equal(restored.address, `https://${copy}.${domain}`);
    assert.deepEqual(restored.missing, []);
    await online(`https://${copy}.${domain}`);
    await page.goto(`https://${copy}.${domain}`);
    await refused(page, website + "/people");
    await refused(page, studio + "/staff/call");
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
