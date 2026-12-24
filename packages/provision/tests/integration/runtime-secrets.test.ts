import assert from "node:assert/strict";
import { mkdtempDisposableSync, readdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { readRuntimeSecrets, runtimeSecrets } from "@repo/provision/runtime-secrets";

await test("the managed host keeps module secrets separate by project and environment", () => {
  using credentials = mkdtempDisposableSync(join(tmpdir(), "pakshi-"));
  const secret = (name: string) => runtimeSecrets(credentials.path, name).moduleSecret;
  const walks = secret("runtime-production-walks");
  assert.match(walks, /^[0-9a-f]{64}$/u);
  assert.notEqual(walks, secret("runtime-preview-walks"));
  assert.notEqual(walks, secret("runtime-production-runs"));
  assert.equal(secret("runtime-production-walks"), walks);
});

await test("an upgrade cannot silently replace a missing module secret", () => {
  using directory = mkdtempDisposableSync(join(tmpdir(), "pakshi-"));
  const managed = "runtime-production-walks";
  const read = () => readRuntimeSecrets(directory.path, managed);
  assert.throws(read, /missing/u);
  assert.deepEqual(readdirSync(directory.path), []);
  const installed = runtimeSecrets(directory.path, managed);
  assert.deepEqual(read(), installed);
  unlinkSync(join(directory.path, "modules-" + managed));
  assert.throws(read, /missing/u);
  assert.deepEqual(readdirSync(directory.path), []);
  assert.throws(() => readRuntimeSecrets(directory.path), /missing/u);
});
