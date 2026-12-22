import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { packageTree } from "./package-tree.mjs"

const document = readFileSync("../../docs/contributing/package-map.mdx", "utf8")
const packages = new Map()
const paths = new Set()
const names = (field) => (field === "-" ? [] : field.split(", "))
for (const line of document.split("\n")) {
  if (
    !line.startsWith("| ") ||
    line.startsWith("| Directory ") ||
    line.startsWith("| ---")
  )
    continue
  const cells = line
    .split("|")
    .slice(1, -1)
    .map((s) => s.trim())
  assert.equal(cells.length, 5, line)
  const [path, name, deps, build, purpose] = cells
  assert.match(path, /^[a-z][a-z0-9-]*(\/[a-z][a-z0-9-]*)*$/)
  assert.match(name, /^(?:@(?:repo|pakshi)\/)?[a-z][a-z0-9-]*$/)
  const key = name.split("/").at(-1)
  assert.ok(purpose && !packages.has(key) && !paths.has(path), line)
  paths.add(path)
  packages.set(key, {
    path,
    name,
    private: name.startsWith("@repo/"),
    imports: names(deps),
    build: names(build),
  })
}

const layout = [
  "apps/*",
  "cloud/*",
  "examples/*",
  "infra",
  "modules/*/*",
  "packages/*",
  "providers/*",
  "studio/*",
  "tooling/*",
]
function dependencies(keys) {
  return Object.fromEntries(
    keys.map((key) => {
      const pkg = packages.get(key)
      assert.ok(pkg, "Unknown package: " + key)
      assert.ok(!pkg.path.startsWith("apps/"), "Cannot import app " + key)
      return [pkg.name, "workspace:*"]
    }),
  )
}

function importsOf(root, seen = new Set()) {
  const { imports } = packages.get(root)
  for (const key of imports) {
    if (seen.has(key)) continue
    seen.add(key)
    importsOf(key, seen)
  }
  return seen
}

const scratch = mkdtempSync(join(tmpdir(), "pakshi-package-map-"))
const turbo = resolve("node_modules/.bin/turbo")
const run = (cmd, ...args) =>
  execFileSync(cmd, args, {
    cwd: scratch,
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      TURBO_TELEMETRY_DISABLED: "1",
    },
    maxBuffer: 8 * 1024 * 1024,
  })
try {
  const write = (file, data) =>
    writeFileSync(join(scratch, file), JSON.stringify(data))
  const { packageManager } = JSON.parse(readFileSync("package.json", "utf8"))
  const root = { name: "pakshi-package-map", private: true }
  write("package.json", root)
  writeFileSync(
    join(scratch, "pnpm-workspace.yaml"),
    "packages:\n" + layout.map((pattern) => "  - " + pattern + "\n").join(""),
  )
  write("turbo.json", JSON.parse(readFileSync("turbo.json", "utf8")))
  for (const [key, pkg] of packages) {
    mkdirSync(join(scratch, pkg.path), { recursive: true })
    const build = [...pkg.build]
    if (key !== "typescript-config") build.push("typescript-config")
    assert.equal(
      new Set([...pkg.imports, ...build]).size,
      pkg.imports.length + build.length,
      "Repeated dependency in " + key,
    )
    write(join(pkg.path, "package.json"), {
      name: pkg.name,
      ...(pkg.private ? { private: true } : { version: "0.0.1" }),
      dependencies: dependencies(pkg.imports),
      devDependencies: dependencies(build),
      scripts: { build: "node --version" },
    })
  }
  // Turbo needs the pin. Adding it before install makes pnpm 12 resolve itself against an empty offline cache.
  run("pnpm", "install", "--offline", "--lockfile-only", "--ignore-scripts")
  write("package.json", { ...root, packageManager })
  const { tasks } = JSON.parse(
    run(
      turbo,
      "--skip-infer",
      "run",
      "build",
      "--dry=json",
      "--cache=local:rw",
    ),
  )
  assert.deepEqual(
    new Set(tasks.map((t) => t.package)),
    new Set(Array.from(packages.values(), (p) => p.name)),
  )
  const byName = new Map(tasks.map((t) => [t.package, t]))
  for (const [key, pkg] of packages) {
    const expected = new Set(
      [...pkg.imports, ...pkg.build].map(
        (k) => packages.get(k).name + "#build",
      ),
    )
    if (key !== "typescript-config")
      expected.add("@repo/typescript-config#build")
    assert.deepEqual(
      new Set(byName.get(pkg.name).dependencies),
      expected,
      pkg.name,
    )
  }
  for (const key of [
    "standalone",
    "local-dev",
    "runtime-worker",
    "deploy",
    "studio",
  ]) {
    for (const dep of importsOf(key)) {
      assert.ok(
        !packages.get(dep).path.startsWith("cloud/"),
        key + " imports managed hosting via " + dep,
      )
    }
  }
  for (const [key, pkg] of packages) {
    if (
      pkg.private &&
      /^(packages|modules|providers|studio|cloud)\//.test(pkg.path)
    ) {
      assert.ok(
        byName.get(pkg.name).dependents.length,
        "Private library has no build consumer: " + key,
      )
    }
  }
  for (const dep of importsOf("abhyas")) {
    const path = packages.get(dep).path
    assert.ok(
      !path.startsWith("cloud/") &&
        !path.startsWith("providers/") &&
        (!path.startsWith("modules/") || path.endsWith("/site")) &&
        ![
          "runtime",
          "runtime-worker",
          "runtime-assembly",
          "deploy",
          "database",
          "contract-generator",
        ].includes(dep),
      "Site imports server code via " + dep,
    )
  }
  for (const key of packages.get("abhyas").imports)
    assert.ok(!packages.get(key).private, "Example imports " + key)
  assert.ok(
    !importsOf("cloud-publisher").has("site-build"),
    "Publisher imports untrusted site build code",
  )
  assert.ok(
    !importsOf("cloud-builder").has("deploy"),
    "Builder imports trusted deployment code",
  )
  const treePath = "../../docs/contributing/package-tree.mdx"
  const page = readFileSync(treePath, "utf8")
  const block = /```text\n[\s\S]*?\n```\n\n\d+ proposed workspaces\./
  assert.ok(block.test(page), "Expected a workspace tree and count")
  const updated = page.replace(block, packageTree(paths))
  if (process.argv.includes("--write-tree")) writeFileSync(treePath, updated)
  assert.ok(
    readFileSync(treePath, "utf8") === updated,
    "Folder tree is stale. Run pnpm run tree:write in experiments/packaging.",
  )
  const internal = Array.from(packages.values()).filter((p) => p.private).length
  console.log(
    tasks.length +
      " workspaces, " +
      internal +
      " private, " +
      (tasks.length - internal) +
      " publishable",
  )
  console.log(
    "All declared build edges resolved. Standalone, Studio and site import checks passed.",
  )
  for (const key of ["subscriptions-runtime", "subscriptions-contract", "ui"]) {
    const { dependents } = byName.get(packages.get(key).name)
    console.log(
      key +
        " direct build consumers: " +
        (dependents.map((t) => t.replace("#build", "")).join(", ") || "none"),
    )
  }
} finally {
  rmSync(scratch, { recursive: true, force: true })
}
