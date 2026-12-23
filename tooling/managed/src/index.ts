import { randomUUID, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { createControl } from "@repo/cloud-client";
import { checkCompatibility, inviteOwner, probe, verifyAssets } from "@repo/deploy";
import { readinessProof, digestSchema, runtimeName, siteName } from "@repo/domains";
import { createDomainProvider } from "@repo/hostnames";
import { installedStorage, provisionBuckets, provisionDatabase } from "@repo/provision";
import { runtimeSecrets } from "@repo/provision/runtime-secrets";
import {
  activeDeployment,
  checkAuthSender,
  checkWebhook,
  publishRuntime,
  stageSite,
  syncAuthOrigin,
  verifySiteBinding,
  verifyRuntimeStorage,
} from "@repo/publish-worker";
import { readDeployment } from "@repo/recovery-kit";
import { decodeBuild, type ReleaseBuild } from "@repo/release-format";
import { deploymentRuntime } from "@repo/runtime-assembly";
import { restoreSource } from "@repo/site-build";

import { lockOperator, manageDomain } from "./domains.ts";
import { bundle, openHost } from "./host.ts";

async function main() {
  const [directory, action, project, ...args] = process.argv.slice(2);
  const [selection, destination] = args;
  if (
    !directory ||
    !action ||
    !["setup", "publish", "pull", "invite-owner", "domain", "inspect", "backup"].includes(action)
  )
    throw new Error(
      "Usage: operator <state-directory> setup | publish <project> <file-or-build-id> | pull <project> <build-id> <directory> | invite-owner <project> <email> | inspect <project> [receipt] | backup <project> <directory> | domain <project> <attach|verify|status|detach> <hostname> [options]",
    );
  using lock = new DatabaseSync(join(directory, "operator.sqlite"));
  lockOperator(lock);
  const host = await openHost(directory, action);
  const { auth, config, control, url, stateDirectory, secret, resources } = host;
  if (action === "setup") {
    for (const { project, owner } of control.projects) {
      await probe(fetch, new URL("/projects/" + project, url), {
        headers: { Authorization: "Bearer " + secret("operator-" + owner) },
      });
    }
    console.log(JSON.stringify({ url, projects: control.projects.map((p) => p.hostname) }));
    return;
  }
  const target = config.projects.find((p) => p.project === project);
  if (!target || !project) throw new Error("Choose a configured project.");
  const { owner, environment, mode } = target;
  const actor = process.env.PAKSHI_OPERATOR ?? owner;
  if (!control.operators.some((o) => o.id === actor)) throw new Error("Unknown operator.");
  const token = secret("operator-" + actor);
  const api = createControl(url, token);
  const runtime = runtimeName(target);
  const namespace = resources[environment];
  const runId = runtime + "-" + host.host;
  const environmentTarget = {
    accountId: auth.accountId,
    stateDirectory,
    name: host.host + "-" + runtime,
  };
  async function verifiedStorage(build: ReleaseBuild) {
    const storage = await installedStorage(environmentTarget, build.config);
    const runtimeVersion = await verifyRuntimeStorage(auth, {
      ...storage,
      name: runtime,
      namespace: namespace.runtimes,
      runId,
      config: build.config,
    });
    return { storage, runtimeVersion };
  }
  if (action === "domain") {
    const result = await manageDomain(args, {
      project,
      owner,
      actor,
      environment,
      canonical: control.projects.find((p) => p.project === project)?.hostname,
      installation: host.host,
      activationToken: host.activationToken,
      auth,
      api,
      provider: createDomainProvider(auth),
      activeDeployment,
      async syncOrigin({ buildId, hostname, active }) {
        const { build } = await api.get(project, buildId);
        if (!build.config.auth) return;
        const { storage } = await verifiedStorage(build);
        await syncAuthOrigin(auth, { databaseId: storage.databaseId, hostname, active });
      },
      db: lock,
    });
    console.log(JSON.stringify(result));
    return;
  }

  if (action === "pull") {
    if (!selection || !destination) throw new Error("Choose a new directory for the project.");
    const { build, uploadedBy } = await api.get(project, selection);
    await restoreSource(build, resolve(destination));
    console.log(JSON.stringify({ buildId: build.id, uploadedBy, destination }));
    return;
  }
  const { role, route, hostname, ...identity } = await api.current(project);
  if (
    (role !== "publisher" && role !== "owner") ||
    identity.owner !== owner ||
    identity.environment !== environment ||
    hostname !== control.projects.find((p) => p.project === project)?.hostname
  )
    throw new Error("Project ownership, hosting or permissions changed.");
  if (action === "inspect" || action === "backup") {
    if (role !== "owner" || actor !== owner)
      throw new Error("Only the project owner can inspect or back up this environment.");
    if (!route) throw new Error("Publish a site before inspecting or backing it up.");
    if (args.length > 1) throw new Error("Expected one receipt or backup destination.");
    const { build } = await api.get(project, route.buildId);
    const { storage, runtimeVersion } = await verifiedStorage(build);
    const deployment = {
      host: "managed" as const,
      project,
      environment,
      runtimeVersion,
      deployment: route.deployment,
    };
    if (action === "backup" && !selection)
      throw new Error("Choose a new directory for the backup.");
    const result = await readDeployment(
      action === "backup" && selection
        ? { action, directory: selection }
        : selection
          ? { action: "inspect", reference: selection }
          : { action: "inspect" },
      { ...auth, ...storage },
      deployment,
      build,
    );
    console.log(JSON.stringify(result));
    return;
  }
  if (identity.expiresAt !== undefined && identity.expiresAt <= Date.now())
    throw new Error("Preview expired.");
  if (!selection)
    throw new Error(action === "invite-owner" ? "Provide an email address." : "Choose a build.");
  const staff = url + "/projects/" + project + "/staff/";
  if (action === "invite-owner") {
    if (role !== "owner")
      throw new Error("Only the project owner can invite the first Studio owner.");
    const result = await inviteOwner({
      staff,
      authorization: "Bearer " + token,
      email: selection,
      directory: host.credentials,
    });
    if (!result.inviteFile) throw new Error("This project already has a Studio owner.");
    console.log(JSON.stringify(result));
    return;
  }
  const stored = digestSchema.safeParse(selection);
  const build = stored.success
    ? (await api.get(project, stored.data)).build
    : decodeBuild(readFileSync(selection));
  const previous = route ? (await api.get(project, route.buildId)).build : undefined;
  if (previous) checkCompatibility(previous, build);
  const authEmailFrom = checkAuthSender({
    mode,
    config: build.config,
    authEmailFrom: process.env.PAKSHI_AUTH_EMAIL_FROM,
  });
  const webhook = checkWebhook({
    mode,
    config: build.config,
    webhook: {
      destination: process.env.PAKSHI_WEBHOOK_DESTINATION,
      url: process.env.PAKSHI_WEBHOOK_URL,
      secret: process.env.PAKSHI_WEBHOOK_SECRET,
    },
  });
  if (!stored.success) await api.upload(project, build);

  if (!previous) {
    const source = await deploymentRuntime(
      await bundle("packages/runtime-worker/src/index.ts"),
      build.config,
      join(host.stateDirectory, "modules.json"),
    );
    const { databaseId } = await provisionDatabase(environmentTarget);
    const {
      PAKSHI_EMAIL_FROM: from,
      PAKSHI_EMAIL_TO: to,
      PAKSHI_EMAIL_DESTINATION: logical,
    } = process.env;
    const options = {
      name: runtime,
      source,
      namespace: namespace.runtimes,
      databaseId,
      ...(await provisionBuckets(environmentTarget, build.config)),
      config: build.config,
      siteOrigin: "https://" + hostname,
      ...runtimeSecrets(build.config, host.credentials, runtime),
      authEmailFrom,
      webhook,
      staffToken: secret("runtime-" + project),
      runId,
      mode,
    };
    await publishRuntime(
      auth,
      from && to && logical ? { ...options, email: { from, to, destination: logical } } : options,
    );
  }
  await probe(
    fetch,
    new URL(staff + "initialize"),
    { method: "POST", headers: { Authorization: "Bearer " + token } },
    runId,
  );
  const siteURL = "https://" + hostname + "/";
  const headers = { "X-Pakshi-Access": secret("access-" + project) };
  let live = route;
  if (live?.buildId !== build.id) {
    const deployment = route?.deployment ?? 0;
    const nonce = randomBytes(32).toString("hex");
    const expectedReady = readinessProof(nonce, runId);
    const activation = {
      expectedReady,
      owner,
      hostname,
      environment,
      buildId: build.id,
      deployment,
      attempt: randomUUID(),
    };
    const site = {
      name: siteName({ ...activation, project, deployment: deployment + 1 }),
      namespace: namespace.sites,
      service: host.host + "-gateway-" + environment,
      props: { project, environment, runtime, nonce },
    };
    await stageSite(auth, { ...site, build, previous });
    await verifySiteBinding(auth, site);
    live = await api.activate(project, activation, host.activationToken);
    await probe(fetch, new URL("api/ready", siteURL), { headers }, expectedReady);
  }
  const page = await fetch(siteURL, {
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  await page.body?.cancel();
  if (page.status !== 200 || page.headers.get("X-Pakshi-Deployment") !== String(live.deployment))
    throw new Error("The site is not serving the selected deployment.");
  await verifyAssets({ site: siteURL, build, headers });
  const headerFile =
    role === "owner" ? join(host.credentials, "staff-" + project + ".header") : undefined;
  if (headerFile) writeFileSync(headerFile, "Authorization: Bearer " + token, { mode: 0o600 });
  const accessFile = join(host.credentials, "access-" + project);
  console.log(
    JSON.stringify({
      site: siteURL,
      staff,
      studio: staff + "studio/",
      headerFile,
      accessFile,
      buildId: live.buildId,
      deployment: live.deployment,
    }),
  );
}

await main();
