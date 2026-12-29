import { aroundEach } from "vitest";

import { currentTest } from "./current-test.ts";

// A reused Worker keeps its modules, but Vitest clears the hooks between files.
aroundEach((run, test) => currentTest.run(test, run));
