import { AsyncLocalStorage } from "node:async_hooks";

import type { TestContext } from "vitest";

// The global onTestFinished can refer to a different test when cases run concurrently.
export const currentTest = new AsyncLocalStorage<TestContext>();
