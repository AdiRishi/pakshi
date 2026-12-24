import assert from "node:assert/strict";
import { mkdtempDisposable, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { bundleModules } from "@repo/runtime-assembly";

await test("a name that only starts like one of Pakshi's own modules needs the host's approval", async () => {
  await using directory = await mkdtempDisposable(join(tmpdir(), "operator-"));
  const catalogue = join(directory.path, "modules.json");
  await writeFile(catalogue, "{}");
  const code = join(directory.path, "seats.js");
  await writeFile(code, "export default {};");
  const own = fileURLToPath(new URL("../node_modules/@pakshi", import.meta.url));
  for (const runtime of [
    "@pakshi/" + relative(own, code),
    "@pakshi/forms-runtime/../" + relative(own, code),
    "@pakshi/forms",
  ])
    await assert.rejects(
      bundleModules([{ id: "seats", runtime, options: {} }], { catalogue }),
      /The host has not approved the seats module/u,
      runtime,
    );
  const [forms] = await bundleModules(
    [{ id: "forms", runtime: "@pakshi/forms-runtime", options: {} }],
    { catalogue },
  );
  assert.equal(forms?.[0], "forms");
});
