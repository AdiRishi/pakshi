import assert from "node:assert/strict";
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { runtimeSecrets } from "@repo/provision/runtime-secrets";

await test("the managed host keeps replay secrets separate by project, environment and purpose", () => {
  using credentials = mkdtempDisposableSync(join(tmpdir(), "pakshi-"));
  const config = {
    auth: { id: "auth" },
    forms: {
      id: "forms",
      definitions: { walk: { controls: ["text"], required: {}, initialQuestions: [] } },
    },
  } as const;
  const secrets = (name: string) => runtimeSecrets(config, credentials.path, name);
  const walks = secrets("runtime-production-walks");
  assert.ok(walks.formReplaySecret);
  assert.match(walks.formReplaySecret, /^[0-9a-f]{64}$/u);
  assert.notEqual(walks.formReplaySecret, walks.siteAuthSecret);
  assert.notEqual(walks.formReplaySecret, secrets("runtime-preview-walks").formReplaySecret);
  assert.notEqual(walks.formReplaySecret, secrets("runtime-production-runs").formReplaySecret);
  assert.deepEqual(secrets("runtime-production-walks"), walks);
});
