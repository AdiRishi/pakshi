// The mistakes all have to fail with what `ERRORS.md` says. `--write` writes that file.
import { join } from "node:path";

import { checkMistakes } from "@repo/testing/mistakes";

const here = import.meta.dirname;
checkMistakes({
  project: here,
  file: join(here, "mistakes.ts"),
  write: process.argv.includes("--write"),
});
