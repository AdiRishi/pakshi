import { appendFileSync } from "node:fs";

import type * as Schema from "effect/Schema";

import { basinCloudflare } from "./basin-cloudflare.ts";

const account = "1".repeat(32);
const worker = "pakshi-host-club-state";
const bucket = "pakshi-host-club-visits";
const scenario = process.env.SCENARIO;
const lifecycle =
  scenario?.startsWith("interrupt-") || scenario === "resume"
    ? basinCloudflare(scenario)
    : undefined;
const reports = "pakshi-host-club-reports";
const reportId = "b".repeat(32);
const saved = {
  status: "created",
  fqn: "Visits",
  logicalId: "Visits",
  instanceId: "a".repeat(32),
  resourceType: "Cloudflare.R2.Bucket",
  props: { name: bucket },
  attr: {
    accountId: account,
    bucketName: scenario === "foreign" ? "other-site-files" : bucket,
    domains: [],
  },
  bindings: [],
  providerVersion: 0,
  downstream: [],
  removalPolicy: "destroy",
  providerMode: "live",
};

const service = {
  ...saved,
  fqn: "Reports",
  logicalId: "Reports",
  resourceType: "Cloudflare.Worker",
  props: { name: reports },
  attr: { accountId: account, workerName: reports, workerId: reportId, urls: [], routes: [] },
  removalPolicy: "retain",
};
const installed =
  scenario === "foreign" || scenario === "populated"
    ? saved
    : scenario === "reused" || scenario === "connected"
      ? service
      : null;
globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  const { origin, pathname, searchParams } = new URL(request.url);
  const api = "https://api.cloudflare.com";
  const prefix = `/client/v4/accounts/${account}`;
  const path = pathname.slice(prefix.length);
  const success = (result: Schema.Json) =>
    Response.json({ success: true, errors: [], messages: [], result });
  if (
    origin === api &&
    pathname.startsWith(prefix + "/") &&
    request.headers.get("authorization") === "Bearer fixture"
  ) {
    const response = await lifecycle?.(request, path);
    if (response) return response;
    if (
      scenario === "connected" &&
      request.method === "DELETE" &&
      path === `/workers/workers/${reportId}` &&
      searchParams.get("force") !== "true"
    )
      return Response.json(
        { success: false, errors: [{ code: 10097, message: "The Worker is still referenced" }] },
        { status: 400 },
      );
    if (request.method === "POST" && path === `/workers/scripts/${worker}/edge-preview`)
      return success({ preview_token: "preview" });
    if (request.method === "GET") {
      if (path === `/workers/scripts/${worker}/settings`) {
        if (scenario === "missing")
          return Response.json(
            { success: false, errors: [{ code: 10007, message: "Worker not found" }] },
            { status: 404 },
          );
        const bindings = Object.entries({
          ALCHEMY_STACK_NAME: "CloudflareStateStore",
          ALCHEMY_STAGE: worker,
          ALCHEMY_CLOUDFLARE_ACCOUNT_ID: account,
          ALCHEMY_STATE_STORE_VERSION:
            scenario === "older" ? "8" : scenario === "newer" ? "10" : "9",
        }).map(([name, text]) => ({ type: "plain_text", name, text }));
        return success({ bindings: scenario === "unrelated" ? [] : bindings });
      }
      if (path === `/workers/workers/${reports}`)
        return success({ id: scenario === "reused" ? "replacement" : reportId, name: reports });
      if (path === `/workers/scripts/${reports}/subdomain`)
        return success({ enabled: false, previews_enabled: false });
      if (path === `/r2/buckets/${bucket}/objects`)
        return success([{ key: "default/visits/metadata.json" }]);
      if (path === "/workers/subdomain") return success({ subdomain: "fixture" });
      if (path === "/workers/subdomain/edge-preview") return success({ token: "session" });
      if (path === "/secrets_store/stores")
        return success([{ id: "store", name: "default_secrets_store" }]);
      if (scenario === "existing") {
        for (const name of [
          "club-sites",
          "club-runtimes",
          "club-site-candidates",
          "club-previews",
        ]) {
          if (path === `/workers/dispatch/namespaces/${name}`)
            return success({ namespace_id: `id-${name}`, namespace_name: name });
        }
      }
      if (path === "/pipelines/v1/streams") return success([]);
      if (path === `/r2/buckets/${bucket}`)
        return success({ name: bucket, storageClass: "Standard" });
    }
  }
  if (origin === `https://${worker}.fixture.workers.dev`) {
    if (request.headers.get("authorization") === "Bearer synthetic") {
      const response = await lifecycle?.(request, pathname);
      if (response) return response;
    }
    if (scenario === "existing" && request.headers.get("authorization") === "Bearer synthetic") {
      const resources = "/state/stacks/PakshiHost/stages/main/resources";
      if (pathname === "/state/stacks") return Response.json(["PakshiHost"]);
      if (
        pathname === resources ||
        pathname === "/state/stacks/PakshiHost/stages/main/replaced-resources"
      )
        return Response.json([]);
      if (pathname.startsWith(resources + "/")) {
        if (request.method === "GET") return Response.json(null);
        if (request.method === "PUT") return Response.json(await request.json());
      }
    }
    if (pathname === "/")
      return new Response(request.headers.has("cf-workers-preview-token") ? "synthetic" : "Ready");
    if (request.method === "GET" && request.headers.get("authorization") === "Bearer synthetic") {
      if (pathname === "/state/stacks") return Response.json(["PakshiBasin"]);
      const resources = "/state/stacks/PakshiBasin/stages/main/resources";
      if (pathname === resources) return Response.json(installed ? [installed.fqn] : []);
      if (pathname.startsWith(resources + "/")) return Response.json(installed);
    }
  }
  appendFileSync("unexpected", `${request.method} ${request.url}\n`);
  return Response.json(
    { success: false, errors: [{ code: 10000, message: "Unexpected request" }] },
    { status: 403 },
  );
};
