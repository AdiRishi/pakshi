import assert from "node:assert/strict";
import { mkdtempDisposableSync, readdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { readRuntimeSecrets, runtimeSecrets } from "@repo/provision/runtime-secrets";

const config = {
  auth: { id: "auth" },
  forms: {
    id: "forms",
    definitions: { walk: { controls: ["text"], required: {}, initialQuestions: [] } },
  },
} as const;

await test("the managed host keeps replay secrets separate by project, environment and purpose", () => {
  using credentials = mkdtempDisposableSync(join(tmpdir(), "pakshi-"));
  const secrets = (name: string) => runtimeSecrets(config, credentials.path, name);
  const walks = secrets("runtime-production-walks");
  assert.ok(walks.formReplaySecret);
  assert.match(walks.formReplaySecret, /^[0-9a-f]{64}$/u);
  assert.notEqual(walks.formReplaySecret, walks.siteAuthSecret);
  assert.notEqual(walks.formReplaySecret, secrets("runtime-preview-walks").formReplaySecret);
  assert.notEqual(walks.formReplaySecret, secrets("runtime-production-runs").formReplaySecret);
  assert.deepEqual(secrets("runtime-production-walks"), walks);
});

await test("an upgrade cannot silently replace missing sign-in or replay credentials", () => {
  using directory = mkdtempDisposableSync(join(tmpdir(), "pakshi-"));
  const managed = "runtime-production-walks";
  const read = () => readRuntimeSecrets(config, directory.path, managed);
  assert.throws(read, /missing/u);
  assert.deepEqual(readdirSync(directory.path), []);
  const installed = runtimeSecrets(config, directory.path, managed);
  assert.deepEqual(read(), installed);
  unlinkSync(join(directory.path, "form-replay-" + managed));
  assert.throws(read, /missing/u);
  assert.deepEqual(readdirSync(directory.path), ["site-auth-" + managed]);
  assert.throws(() => readRuntimeSecrets(config, directory.path), /missing/u);
});
