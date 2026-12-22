import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { after, before, test } from "node:test"
import { convertV4MiniflareOptions, Miniflare } from "miniflare"

const archive = mkdtempSync(join(tmpdir(), "pakshi-release-"))
const built = ".cloudflare/output/v1/workers/default"
const reviewed = join(archive, "reviewed")
const later = join(archive, "later")
const cli = (name) => resolve("node_modules/.bin", name)

function build(destination, heading) {
  execFileSync(cli("cf"), ["build"], {
    env: {
      PATH: process.env.PATH,
      HOME: archive,
      CI: "true",
      VITE_CATALOGUE_HEADING: heading,
    },
  })
  for (const part of ["bundle", "assets"])
    cpSync(join(built, part), join(destination, part), { recursive: true })
}

before(() => {
  build(reviewed, "Abhyas courses")
  build(later, "New catalogue")
  execFileSync(cli("tsc"), [], { stdio: "inherit" })
})
after(() => rmSync(archive, { recursive: true, force: true }))

async function serve(t, root, course, assets = join(root, "assets")) {
  const bundle = join(root, "bundle")
  const opts = {
    compatibilityDate: "2026-12-01",
    compatibilityFlags: ["nodejs_compat"],
  }
  const files = readdirSync(bundle, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => join(f.parentPath, f.name))
  const main = join(bundle, "index.js")
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          ...opts,
          name: "abhyas",
          modulesRoot: bundle,
          modules: [main, ...files.filter((f) => f !== main)].map((path) => ({
            type: "ESModule",
            path,
          })),
          serviceBindings: { PAKSHI: "runtime" },
          assets: {
            routerConfig: { has_user_worker: true },
            directory: assets,
          },
        },
        {
          ...opts,
          name: "runtime",
          modules: true,
          script:
            "export default {fetch(request,env){return new Response(env.COURSE)}}",
          bindings: { COURSE: course },
        },
      ],
    }),
  )
  t.after(() => mf.dispose())
  return (path) => mf.dispatchFetch("https://abhyas.example" + path)
}

async function catalogue(request) {
  const response = await request("/")
  assert.equal(response.status, 200)
  const html = await response.text()
  const scripts = Array.from(
    html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.js)"/g),
    (match) => match[1],
  )
  assert.ok(scripts.length)
  return { html, scripts }
}

async function checkScripts(request, scripts, source) {
  for (const path of scripts) {
    const response = await request(path)
    assert.equal(response.status, 200, path)
    assert.deepEqual(
      Buffer.from(await response.arrayBuffer()),
      readFileSync(join(source, "assets", path)),
    )
  }
}

test("publishing the reviewed build preserves the heading and browser code while changing the course backend", async (t) => {
  const preview = await serve(t, reviewed, "Practice course")
  const production = await serve(t, reviewed, "Workplace wellbeing")
  const page = await catalogue(preview)
  const live = await catalogue(production)
  assert.match(page.html, /<h1>Abhyas courses<\/h1><p>Practice course<\/p>/)
  assert.match(live.html, /<h1>Abhyas courses<\/h1><p>Workplace wellbeing<\/p>/)
  assert.deepEqual(live.scripts, page.scripts)
  await checkScripts(production, page.scripts, reviewed)
})

test("an open page can load its original scripts after publication and rollback", async (t) => {
  const retained = join(archive, "published-assets")
  for (const build of [reviewed, later]) {
    cpSync(join(build, "assets", "assets"), join(retained, "assets"), {
      recursive: true,
    })
  }
  const current = await serve(t, later, "Workplace wellbeing", retained)
  const restored = await serve(t, reviewed, "Workplace wellbeing", retained)
  const first = await catalogue(restored)
  const next = await catalogue(current)
  assert.match(first.html, /<h1>Abhyas courses<\/h1>/)
  assert.match(next.html, /<h1>New catalogue<\/h1>/)
  assert.notDeepEqual(first.scripts, next.scripts)
  await checkScripts(current, first.scripts, reviewed)
  await checkScripts(restored, next.scripts, later)
})
