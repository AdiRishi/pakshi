import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import {
  cpSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

const store = execFileSync("pnpm", ["store", "path"], {
  encoding: "utf8",
}).trim()

function run(cwd, cmd, ...args) {
  return execFileSync(cmd, args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      pnpm_config_store_dir: store,
      TURBO_TELEMETRY_DISABLED: "1",
    },
  })
}

test("a site installed outside the workspace sees the current contract without installing the runtime", (t) => {
  const scratch = mkdtempSync(join(tmpdir(), "pakshi-packaging-"))
  t.after(() => rmSync(scratch, { recursive: true, force: true }))
  const repo = join(scratch, "workspace")
  const site = join(repo, "modules/subscriptions/site")
  const runtime = join(repo, "modules/subscriptions/runtime")
  const shared = join(repo, "modules/subscriptions/contract")
  mkdirSync(repo)
  for (const file of [
    "package.json",
    "turbo.json",
    "pnpm-workspace.yaml",
    "pnpm-lock.yaml",
    ".gitignore",
    "modules/subscriptions/site/package.json",
    "modules/subscriptions/site/build.mjs",
    "modules/subscriptions/runtime/package.json",
    "modules/subscriptions/runtime/build.mjs",
    "modules/subscriptions/contract/package.json",
    "modules/subscriptions/contract/sites.ts",
  ]) {
    cpSync(file, join(repo, file), { recursive: true })
  }
  const contract = join(shared, "contract.ts")
  cpSync("../module-author/subscriptions/contract.ts", contract)
  cpSync("../module-author/generate.ts", join(shared, "generate.ts"))
  run(repo, "pnpm", "install", "--offline", "--frozen-lockfile")

  function build() {
    return run(
      repo,
      "pnpm",
      "exec",
      "turbo",
      "run",
      "build",
      "--cache=local:rw",
    )
  }

  function installPackage(source, destination) {
    const root = join(scratch, destination)
    mkdirSync(root)
    const { name, version, type, files, exports, dependencies, publishConfig } =
      JSON.parse(readFileSync(join(source, "package.json"), "utf8"))
    const manifest = { name, version, type, files, exports, dependencies }
    const stage = join(source, publishConfig.directory)
    rmSync(stage, { recursive: true, force: true })
    cpSync(join(source, "dist"), join(stage, "dist"), { recursive: true })
    writeFileSync(join(stage, "package.json"), JSON.stringify(manifest))
    run(source, "pnpm", "pack", "--out", join(root, "package.tgz"))
    writeFileSync(
      join(root, "package.json"),
      JSON.stringify({
        private: true,
        type: "module",
        devDependencies: { typescript: "7.0.2" },
        dependencies: { [name]: "file:./package.tgz" },
      }),
    )
    run(root, "pnpm", "install", "--offline")
    return root
  }

  function installSite(revision, states) {
    const root = installPackage(site, revision)
    const installed = run(
      root,
      "pnpm",
      "list",
      "--prod",
      "--depth",
      "Infinity",
      "--json",
    )
    assert.match(installed, /"@pakshi-lab\/subscriptions"/)
    assert.doesNotMatch(
      installed,
      /"(?:effect|@pakshi-lab\/subscriptions-runtime|@repo\/subscriptions-contract)"/,
    )
    const key = run(
      root,
      "node",
      "--input-type=module",
      "-e",
      'import { id } from "@pakshi-lab/subscriptions"; console.log(id)',
    )
    assert.equal(key.trim(), "subscriptions")
    writeFileSync(
      join(root, "use.ts"),
      `
      import { id, type Site } from "@pakshi-lab/subscriptions"
      declare const site: Site
      type Expected = ${states}
      const known: Expected = await site[id].current()
      declare const status: Expected
      const accepted: Awaited<ReturnType<Site[typeof id]["current"]>> = status
      // @ts-expect-error Only the runtime can reconcile billing.
      site[id].reconcile
    `,
    )
    run(
      root,
      join(root, "node_modules/.bin/tsc"),
      "--strict",
      "--noEmit",
      "--module",
      "NodeNext",
      "--target",
      "ES2023",
      "use.ts",
    )
  }

  build()
  const host = installPackage(runtime, "host")
  run(
    host,
    "node",
    "--input-type=module",
    "-e",
    `
    import assert from "node:assert/strict"
    import { api } from "@pakshi-lab/subscriptions-runtime/contract"
    assert.ok(api.requests.has("current"))
  `,
  )
  const original = '"active" | "expired" | "none"'
  installSite("original", original)
  writeFileSync(
    contract,
    readFileSync(contract, "utf8").replace('"expired"', '"expired", "paused"'),
  )
  build()
  installSite("changed", original + ' | "paused"')
  rmSync(join(site, "dist"), { recursive: true })
  rmSync(join(runtime, "dist"), { recursive: true })
  rmSync(join(shared, "dist"), { recursive: true })
  t.diagnostic(
    build()
      .split("\n")
      .filter((line) => line.includes("Cached:"))
      .join(""),
  )
  installSite("restored", original + ' | "paused"')
})
