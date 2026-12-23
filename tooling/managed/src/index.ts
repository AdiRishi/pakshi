import { randomUUID, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { createControl } from "@repo/cloud-client";
import { checkCompatibility, inviteOwner, probe, verifyAssets } from "@repo/deploy";
import { readinessProof, digestSchema, runtimeName, siteName } from "@repo/domains";
import { provisionDatabase, provisionMedia } from "@repo/provision";
import { publishRuntime, stageSite, verifySiteBinding } from "@repo/publish-worker";
import { decodeBuild } from "@repo/release-format";
import { restoreSource } from "@repo/site-build";

import { bundle, openHost } from "./host.ts";

async function main() {
  const [directory, action, project, selection, destination] = process.argv.slice(2);
  if (!directory || !action || !["setup", "publish", "pull", "invite-owner"].includes(action))
    throw new Error(
      "Usage: operator <state-directory> setup | publish <project> <file-or-build-id> | pull <project> <build-id> <directory> | invite-owner <project> <email>",
    );
  using lock = new DatabaseSync(join(directory, "operator.sqlite"));
  lock.exec("BEGIN EXCLUSIVE");
  const host = await openHost(directory, action === "setup");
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
  if (!selection)
    throw new Error(action === "invite-owner" ? "Provide an email address." : "Choose a build.");
  const { owner, environment, mode } = target;
  const actor = process.env.PAKSHI_OPERATOR ?? owner;
  if (!control.operators.some((o) => o.id === actor)) throw new Error("Unknown operator.");
  const token = secret("operator-" + actor);
  const api = createControl(url, token);
  if (action === "pull") {
    if (!destination) throw new Error("Choose a new directory for the project.");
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
  if (identity.expiresAt !== undefined && identity.expiresAt <= Date.now())
    throw new Error("Preview expired.");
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
  if (!stored.success) await api.upload(project, build);

  const runtime = runtimeName(target);
  const namespace = resources[environment];
  const runId = runtime + "-" + host.host;
  if (!previous) {
    const environmentTarget = {
      accountId: auth.accountId,
      stateDirectory,
      name: host.host + "-" + runtime,
    };
    const { databaseId } = await provisionDatabase(environmentTarget);
    const {
      PAKSHI_EMAIL_FROM: from,
      PAKSHI_EMAIL_TO: to,
      PAKSHI_EMAIL_DESTINATION: logical,
    } = process.env;
    const options = {
      name: runtime,
      source: await bundle("packages/runtime-worker/src/index.ts"),
      namespace: namespace.runtimes,
      databaseId,
      mediaBucketName: build.config.media ? await provisionMedia(environmentTarget) : undefined,
      config: build.config,
      siteOrigin: "https://" + hostname,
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
