import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { isBuiltin } from "node:module";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

import { installPacked, namedPackages } from "@repo/packaging/packed-copy";
import { expect, it } from "vitest";

const run = promisify(execFile);

const consumer = `
import { defineExtension } from "@pakshi/module";
import { connect } from "@pakshi/module/added";
import { contract } from "@pakshi/module/contract";
import { accounts } from "@pakshi/module/contracts";
import { answerTo, defineModule } from "@pakshi/module/runtime";
import * as Effect from "effect/Effect";
import { defineSite } from "pakshi";

const seats = defineExtension({
  id: "school-seats", data: {},
  setup: (own, { rows, perRow }) => ({ capacity: () => rows * perRow }),
});
const site = defineSite({
  name: "Ceramics school", languages: ["en"], timeZone: "Europe/London",
  data: {}, extensions: { hall: seats({ rows: 3, perRow: 8 }) },
});
const register = defineModule(contract("school-register", { operations: {} }), {
  handlers: {}, migrations: [],
  answers: [answerTo(accounts, "opens", () => Effect.succeed([]))],
});
console.log(site.extensions.hall.capacity(), connect([register]).modules[0].id);
`;

it("lets a site load an extension and a Runtime module without installing Vitest", async () => {
  await using copy = await installPacked(resolve(import.meta.dirname, ".."), [
    "pakshi",
    "effect",
    "@cloudflare/workers-types",
  ]);
  const { project, installed } = copy;
  const { stdout } = await run(process.execPath, ["--input-type=module", "-e", consumer], {
    cwd: project,
  });
  expect(stdout.trim()).toBe("24 school-register");
  const manifest: {
    dependencies: Record<string, string>;
    peerDependencies: Record<string, string>;
  } = JSON.parse(await readFile(join(installed, "package.json"), "utf8"));
  expect(manifest).toMatchObject({
    dependencies: { "@cloudflare/workers-types": expect.stringMatching(/^\d/u) },
    peerDependencies: {
      pakshi: expect.stringMatching(/^\^\d/u),
      effect: expect.stringMatching(/^\d/u),
    },
    peerDependenciesMeta: { vitest: { optional: true } },
  });
  const declared = { ...manifest.dependencies, ...manifest.peerDependencies };
  const imports = await namedPackages(installed);
  expect(imports.filter((name) => !isBuiltin(name) && !Object.hasOwn(declared, name))).toEqual([]);
});
