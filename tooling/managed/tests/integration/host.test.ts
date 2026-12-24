import assert from "node:assert/strict";
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { openHost } from "../../src/host.ts";

await test("reading an existing host uses its deployed names and never provisions replacement resources", async () => {
  using directory = mkdtempDisposableSync(join(tmpdir(), "installed-host-"));
  const credentials = join(directory.path, "credentials");
  mkdirSync(credentials);
  const settings = {
    name: "private",
    accountId: "a".repeat(32),
    projects: [
      {
        project: "walks",
        owner: "club",
        mode: "production",
        grants: [],
      },
    ],
  };
  writeFileSync(join(directory.path, "host.json"), JSON.stringify(settings));
  for (const id of ["installation", "operator-club", "activation", "runtime-walks"])
    writeFileSync(join(credentials, id), "a".repeat(64));

  const bindings = [
    { name: "RELEASES", type: "r2_bucket", bucket_name: "installed-builds" },
    { name: "SITES", type: "dispatch_namespace", namespace: "current-sites" },
    { name: "RUNTIMES", type: "dispatch_namespace", namespace: "current-runtimes" },
    { name: "ACTIVATION_TOKEN", type: "secret_text" },
  ];
  const provider: NonNullable<Parameters<typeof openHost>[2]> = {
    async cloudflareToken() {
      return "account";
    },
    async getSubdomain() {
      return "example";
    },
    async activeDeployment(_auth, name, owner) {
      assert.equal(owner, "private-aaaaaaaa");
      return { id: "release", versionId: name };
    },
    async cloudflare(_auth, path, init) {
      assert.equal(init?.method ?? "GET", "GET");
      const worker = path.split("/").at(-1) ?? "";
      if (worker === "private-aaaaaaaa-api") return { bindings };
      const bucket_name = worker + "-code";
      return { bindings: [{ name: "WORKFLOW_CODE", type: "r2_bucket", bucket_name }] };
    },
    async provisionControl() {
      throw new Error("Unexpected provision");
    },
  };

  for (const action of ["domain", "inspect", "backup", "pull", "publish", "reset-password"]) {
    const { resources } = await openHost(directory.path, action, provider);
    assert.deepEqual(resources, {
      bucketName: "installed-builds",
      workflowCode: "private-aaaaaaaa-workflows-code",
      sites: "current-sites",
      runtimes: "current-runtimes",
    });
  }
  bindings.push({ name: "SITES", type: "dispatch_namespace", namespace: "other-sites" });
  await assert.rejects(openHost(directory.path, "backup", provider), /SITES/u);
});
