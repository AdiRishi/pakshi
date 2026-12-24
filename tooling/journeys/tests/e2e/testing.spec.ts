import { execFile } from "node:child_process";
import { copyFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { test } from "../installed-site.ts";

test("a site's own test gives a visitor access as staff do, and they play the recording", async ({
  weekendWalks: cwd,
}) => {
  const file = "tests/listening.test.ts";
  await copyFile(new URL("../site/listening.test.ts", import.meta.url), join(cwd, file));
  await promisify(execFile)("node", ["--test", file], { cwd });
});
