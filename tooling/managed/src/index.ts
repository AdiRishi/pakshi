import { randomUUID, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { createControl } from "@repo/cloud-client";
import {
  checkCompatibility,
  inviteOwner,
  issuePasswordReset,
  prepareRelease,
  probe,
  verifyAssets,
} from "@repo/deploy";
import { readinessProof, digestSchema, runtimeName, siteName } from "@repo/domains";
import { createDomainProvider } from "@repo/hostnames";
import { installedStorage } from "@repo/provision";
import {
  activeDeployment,
  stageSite,
  syncOrigin,
  verifySiteBinding,
  verifyRuntimeStorage,
} from "@repo/publish-worker";
import { printReport, readDeployment } from "@repo/recovery-kit";
import {
  decodeBuild,
  operatorSettings,
  refuseExposedSettings,
  type ReleaseBuild,
} from "@repo/release-format";
import { restoreSource } from "@repo/site-build";

import { workflowHostName } from "./dispatch.ts";
import { lockOperator, manageDomain } from "./domains.ts";
import { openHost } from "./host.ts";
import { prepareRuntime } from "./runtime.ts";

export async function runOperator(argv: string[]) {
  const [directory, action, project, ...args] = argv;
  const [selection, destination] = args;
  if (
    !directory ||
    !action ||
    ![
      "setup",
      "publish",
      "pull",
      "invite-owner",
      "reset-password",
      "upgrade-runtime",
      "domain",
      "inspect",
      "backup",
    ].includes(action)
  )
    throw new Error(
      "Usage: operator <state-directory> setup | publish <project> <file-or-build-id> [--confirm-existing-runtime <deployment-id> | --confirm-not-sent <attempt-id>] | upgrade-runtime <project> | pull <project> <build-id> <directory> | invite-owner <project> <email> | reset-password <project> <email> | inspect <project> [reference] | backup <project> <directory> | domain <project> <attach|verify|status|detach> <hostname> [options]",
    );
  const issueLink = action === "invite-owner" || action === "reset-password";
  if (issueLink && (!project || args.length !== 1))
    throw new Error("Provide one project and one staff email address.");
  const upgrading = action === "upgrade-runtime";
  if (upgrading && args.length) throw new Error("upgrade-runtime takes only a project.");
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
  const originalRuntime = runtimeName(target);
  const namespace = resources[environment];
  const runId = originalRuntime + "-" + host.host;
  const environmentTarget = {
    accountId: auth.accountId,
    stateDirectory,
    name: host.host + "-" + originalRuntime,
  };
  async function verifiedStorage(build: ReleaseBuild, runtime: string) {
    const storage = await installedStorage(environmentTarget);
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
      async syncOrigin({ buildId, runtime, hostname, active }) {
        const { build } = await api.get(project, buildId);
        const { storage } = await verifiedStorage(build, runtime);
        await syncOrigin(auth, { databaseId: storage.databaseId, hostname, active });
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
  const { role, route, hostname, ...identity } = upgrading
    ? await api.upgradeTarget(project, host.activationToken)
    : await api.current(project);
  if (
    (role !== "publisher" && role !== "owner") ||
    identity.owner !== owner ||
    identity.environment !== environment ||
    hostname !== control.projects.find((p) => p.project === project)?.hostname ||
    (route &&
      (route.project !== project ||
        route.environment !== environment ||
        route.owner !== owner ||
        route.hostname !== hostname))
  )
    throw new Error("Project ownership, hosting or permissions changed.");
  if (action === "inspect" || action === "backup") {
    if (role !== "owner" || actor !== owner)
      throw new Error("Only the project owner can inspect or back up this environment.");
    if (!route) throw new Error("Publish a site before inspecting or backing it up.");
    if (args.length > 1) throw new Error("Expected one reference or backup destination.");
    const { build } = await api.get(project, route.buildId);
    const installation = (await api.get(project, route.installationBuild)).build;
    const { storage, runtimeVersion } = await verifiedStorage(installation, route.runtime);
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
    printReport(result);
    return;
  }
  if (identity.expiresAt !== undefined && identity.expiresAt <= Date.now())
    throw new Error("Preview expired.");
  const staff = url + "/projects/" + project + "/staff/";
  if (issueLink) {
    if (!selection) throw new Error("Provide a staff email address.");
    if (role !== "owner" || actor !== owner)
      throw new Error("Use the configured project owner to issue a private Studio link.");
    const recipient = {
      staff,
      authorization: "Bearer " + token,
      email: selection,
      directory: host.credentials,
    };
    if (action === "reset-password") {
      const result = await issuePasswordReset({
        ...recipient,
        activationToken: host.activationToken,
      });
      console.log(JSON.stringify(result));
      return;
    }
    const result = await inviteOwner(recipient);
    if (!result.inviteFile) throw new Error("This project already has a Studio owner.");
    console.log(JSON.stringify(result));
    return;
  }
  if (upgrading && (role !== "owner" || actor !== owner))
    throw new Error("Only the project owner can upgrade the Runtime.");
  if (upgrading && route && route.deployment > 1 && !route.runtimeAttempt && !route.previousBuildId)
    throw new Error(
      "This route lacks the previous build ID. Publish a different compatible site build before upgrading so open tabs keep their assets.",
    );
  const selected = upgrading ? route?.buildId : selection;
  if (!selected)
    throw new Error(upgrading ? "Publish a site before upgrading its Runtime." : "Choose a build.");
  const [, flag, confirm] = args;
  if (
    !upgrading &&
    args.length !== 1 &&
    (args.length !== 3 ||
      (flag !== "--confirm-existing-runtime" && flag !== "--confirm-not-sent") ||
      !confirm)
  )
    throw new Error("Expected a build and one optional Runtime confirmation.");
  if (confirm && (role !== "owner" || actor !== owner))
    throw new Error("Only the project owner can confirm an existing Runtime.");
  const stored = digestSchema.safeParse(selected);
  const build = stored.success
    ? (await api.get(project, stored.data)).build
    : decodeBuild(readFileSync(selected));
  if (build.workflows?.length && !resources.workflowCode)
    throw new Error(
      "Run managed setup to install the workflow hosts before publishing this build.",
    );
  const settings = operatorSettings(build, process.env, mode);
  if (!stored.success) refuseExposedSettings(build, settings);
  const previous =
    route && route.buildId !== build.id ? (await api.get(project, route.buildId)).build : undefined;
  if (previous) checkCompatibility(previous, build);
  const attempt = randomUUID();
  const runtimeAttempt = upgrading ? attempt : route?.runtimeAttempt;
  const runtime = runtimeName(target, runtimeAttempt);
  const nonce = randomBytes(32).toString("hex");
  const installation = route ? (await api.get(project, route.installationBuild)).build : build;
  const deployment = route?.deployment ?? 0;
  const name = siteName({
    project,
    environment,
    buildId: build.id,
    deployment: deployment + 1,
    attempt,
  });
  const proof = (schema: string) =>
    readinessProof({ nonce, runId, runtimeAttempt, schema, site: name });
  const plan = await prepareRuntime({
    auth,
    db: lock,
    storage: environmentTarget,
    credentials: host.credentials,
    route,
    upgrade: upgrading && route ? { name: runtime, expectedReady: proof(route.schema) } : undefined,
    confirm: flag === "--confirm-existing-runtime" ? confirm : undefined,
    notSent: flag === "--confirm-not-sent" ? confirm : undefined,
    runtime: {
      name: originalRuntime,
      namespace: namespace.runtimes,
      preview: environment === "preview",
      queueName: host.queueName,
      ...(resources.workflowCode && {
        workflowHost: {
          service: workflowHostName(host.host, environment),
          environment: originalRuntime,
          props: {
            project,
            environment,
            ...(identity.expiresAt !== undefined && { expiresAt: identity.expiresAt }),
            ...(runtimeAttempt && { runtimeAttempt }),
          },
        },
      }),
      config: installation.config,
      siteOrigin: "https://" + hostname,
      publicUrl: staff,
      staffToken: secret("runtime-" + project),
      runId,
      mode,
    },
  });
  if (!stored.success) await api.upload(project, build);
  const verifyRuntime = plan.install ? await plan.install() : plan.verify;
  if (!upgrading)
    await probe(
      fetch,
      new URL(staff + "initialize"),
      { method: "POST", headers: { Authorization: "Bearer " + token } },
      runId,
    );
  const siteURL = "https://" + hostname + "/";
  const headers = { "X-Pakshi-Access": secret("access-" + project) };
  let live = route;
  if (plan.resume) {
    await probe(fetch, new URL("api/ready", siteURL), { headers }, plan.resume);
  } else if (upgrading || live?.buildId !== build.id || build.settings) {
    // The same build can carry new values, and Cloudflare does not say which ones are installed.
    const schema = await prepareRelease(
      fetch,
      staff,
      { Authorization: "Bearer " + token, "X-Pakshi-Activation": host.activationToken },
      // Selecting a saved build is how a managed site rolls back.
      { build, rollback: stored.success },
    );
    const expectedReady = proof(schema);
    const activation = {
      expectedReady,
      schema,
      owner,
      hostname,
      environment,
      buildId: build.id,
      deployment,
      attempt,
    };
    const upgrade = upgrading ? { ...activation, upgradeRuntime: true as const } : undefined;
    if (upgrade && (await api.initializeRuntime(project, upgrade, host.activationToken)) !== runId)
      throw new Error("The staged Runtime did not confirm the expected environment.");
    const site = {
      name,
      namespace: namespace.sites,
      service: host.host + "-gateway-" + environment,
      props: {
        project,
        environment,
        runtime,
        nonce,
        site: name,
        schema,
        deployment: deployment + 1,
        ...(runtimeAttempt && { runtimeAttempt }),
      },
    };
    const retained =
      route?.buildId === build.id && route.previousBuildId
        ? (await api.get(project, route.previousBuildId)).build
        : previous;
    await stageSite(auth, { ...site, build, settings, previous: retained });
    await verifySiteBinding(auth, site);
    await plan.verifyLive?.();
    await verifyRuntime();
    live = await api.activate(project, upgrade ?? activation, host.activationToken);
    if (live.site !== site.name || live.runtime !== runtime || live.schema !== schema)
      throw new Error("The control API selected a different site or Runtime.");
    await probe(fetch, new URL("api/ready", siteURL), { headers }, expectedReady);
  }
  const page = await fetch(siteURL, {
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  await page.body?.cancel();
  if (
    !live ||
    page.status !== 200 ||
    page.headers.get("X-Pakshi-Deployment") !== String(live.deployment)
  )
    throw new Error("The site is not serving the selected deployment.");
  if (live.workflows && (plan.resume || live.deployment === route?.deployment)) {
    await probe(
      fetch,
      new URL("workflow-catalogue/recover", staff),
      {
        method: "POST",
        headers: { Authorization: "Bearer " + token, "X-Pakshi-Activation": host.activationToken },
      },
      String(live.deployment),
    );
  }
  await verifyAssets({ site: siteURL, build, headers });
  await verifyRuntime();
  plan.complete?.();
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
      runtime: live.runtime,
    }),
  );
}

if (import.meta.main) await runOperator(process.argv.slice(2));
