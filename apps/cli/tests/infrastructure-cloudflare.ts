import { appendFileSync } from "node:fs";

import type * as Schema from "effect/Schema";
const account = "1".repeat(32);
const worker = "pakshi-host-club-state";
const bucket = "pakshi-host-club-visits";
const scenario = process.env.SCENARIO;
const foreign = scenario === "foreign";
const saved = {
  status: "created",
  fqn: "Visits",
  logicalId: "Visits",
  instanceId: "a".repeat(32),
  resourceType: "Cloudflare.R2.Bucket",
  props: { name: bucket },
  attr: { accountId: account, bucketName: "other-site-files", domains: [] },
  bindings: [],
  providerVersion: 0,
  downstream: [],
  removalPolicy: "destroy",
  providerMode: "live",
};

globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  const { origin, pathname } = new URL(request.url);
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
      if (pathname === resources) return Response.json(foreign ? ["Visits"] : []);
      if (pathname.startsWith(resources + "/")) return Response.json(foreign ? saved : null);
    }
  }
  appendFileSync("unexpected", `${request.method} ${request.url}\n`);
  return Response.json(
    { success: false, errors: [{ code: 10000, message: "Unexpected request" }] },
    { status: 403 },
  );
};
