import { execFile } from "node:child_process";
import { copyFile, mkdir, mkdtempDisposable, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { expect } from "@playwright/test";
import { pack } from "@repo/package-checks/pack";

import { launch, test } from "../installed-site.ts";

const run = promisify(execFile);
const example = new URL("../../../../examples/reservations/", import.meta.url);

async function installHost(cwd: string) {
  const packages = pack(cwd, ["@pakshi/runtime"]);
  const { version }: { version: string } = JSON.parse(
    await readFile(new URL(import.meta.resolve("effect/package.json")), "utf8"),
  );
  await writeFile(
    join(cwd, "package.json"),
    JSON.stringify({
      private: true,
      type: "module",
      dependencies: { ...packages, effect: version },
    }),
  );
  await run("pnpm", ["install", "--prefer-offline", "--ignore-scripts"], { cwd });
  await mkdir(join(cwd, "src"));
  const catalogue = join(cwd, "modules.json");
  await copyFile(new URL("modules.json", example), catalogue);
  await copyFile(new URL("src/runtime.ts", example), join(cwd, "src/runtime.ts"));
  return catalogue;
}

test("an independently installed module keeps its reservations when the SDK name changes", async ({
  createSite,
  request,
}) => {
  await using host = await mkdtempDisposable(join(tmpdir(), "pakshi-catalogue-"));
  const catalogue = await installHost(host.path);
  const cwd = await createSite("gallery");
  await copyFile(new URL("src/site.ts", example), join(cwd, "src/reservations.ts"));
  const config = join(cwd, "pakshi.config.ts");
  const original = await readFile(config, "utf8");
  async function configure(alias: string, capacity = 1) {
    await writeFile(
      config,
      'import { reservations } from "./src/reservations.ts";\n' +
        original.replace("modules: {", `modules: { ${alias}: reservations(${capacity}),`),
    );
    await writeFile(
      join(cwd, "src/routes/reserve.ts"),
      `import { createFileRoute } from "@tanstack/react-router";
       export const Route = createFileRoute("/reserve")({
         server: { handlers: { POST: async ({ context, request }) =>
           Response.json(await context.site.${alias}.reserve(await request.text())) } }
       });`,
    );
  }
  await configure("places", 0);
  await run("pnpm", ["build"], { cwd });
  await expect(
    run(
      "pnpm",
      [
        "exec",
        "pakshi",
        "deploy",
        "--prebuilt",
        "--name",
        "gallery",
        "--account-id",
        "0".repeat(32),
      ],
      {
        cwd,
        env: { ...process.env, PAKSHI_CATALOGUE: catalogue },
      },
    ),
  ).rejects.toThrow("Invalid module settings.");
  await configure("places");
  const missing = join(host.path, "empty.json");
  await writeFile(missing, "{}");
  await expect(
    run("pnpm", ["check"], { cwd, env: { ...process.env, PAKSHI_CATALOGUE: missing } }),
  ).rejects.toThrow("reservations@1.0.0");
  async function reserve(site: string, reference: string) {
    const result = await request.post(new URL("/reserve", site).href, { data: reference });
    await expect(result).toBeOK();
    return result.json();
  }
  {
    await using first = await launch({ directory: cwd, catalogue }, "--built");
    expect(await reserve(first.site, "alice")).toBe("reserved");
  }
  await configure("tickets");
  await run("pnpm", ["check"], { cwd, env: { ...process.env, PAKSHI_CATALOGUE: catalogue } });
  await using next = await launch({ directory: cwd, catalogue }, "--built");
  expect(await reserve(next.site, "ben")).toBe("full");
  expect(await reserve(next.site, "alice")).toBe("reserved");
});
