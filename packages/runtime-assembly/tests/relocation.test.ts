import assert from "node:assert/strict";
import { mkdtempDisposable, rename, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { assembleRuntime } from "@repo/runtime-assembly";

await test("moving the operator's catalogue preserves the deployed Runtime fingerprint", async () => {
  await using first = await mkdtempDisposable(join(tmpdir(), "operator-"));
  await using next = await mkdtempDisposable(join(tmpdir(), "replacement-"));
  const runtime = "export default class Runtime {} export class SiteApi {}";
  const config = {
    extensions: [{ id: "extension", name: "seats", version: "1.0.0", options: {} }],
  } as const;
  const catalogue = "modules.json";
  const entry = "index.ts";
  await writeFile(join(first.path, catalogue), JSON.stringify({ "seats@1.0.0": entry }));
  const capacity = "capacity.cjs";
  await writeFile(join(first.path, capacity), "module.exports = 2;");
  await writeFile(
    join(first.path, entry),
    'import capacity from "./capacity.cjs"; export default { capacity };',
  );
  const deployed = await assembleRuntime(runtime, config, join(first.path, catalogue));
  for (const file of [entry, catalogue, capacity])
    await rename(join(first.path, file), join(next.path, file));
  const moved = join(next.path, catalogue);
  assert.equal(await assembleRuntime(runtime, config, moved), deployed);
  await writeFile(join(next.path, capacity), "module.exports = 3;");
  assert.notEqual(await assembleRuntime(runtime, config, moved), deployed);
});
