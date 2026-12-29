import { AsyncLocalStorage } from "node:async_hooks";
import { mkdtempDisposable } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { aroundEach } from "vitest";

// A global onTestFinished can attach cleanup to another concurrent case.
const resources = new AsyncLocalStorage<AsyncDisposableStack>();

aroundEach(async (run) => {
  await using stack = new AsyncDisposableStack();
  await resources.run(stack, run);
});

export function testResources() {
  const stack = resources.getStore();
  if (!stack) throw new Error("Open test resources inside a test.");
  return stack;
}

export async function temporaryDirectory(prefix: string) {
  return testResources().use(await mkdtempDisposable(join(tmpdir(), prefix))).path;
}
