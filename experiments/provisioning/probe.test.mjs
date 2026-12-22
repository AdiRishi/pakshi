import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { convertV4MiniflareOptions, Miniflare } from "miniflare"

function operator(t) {
  const root = mkdtempSync(join(tmpdir(), "pakshi-provision-"))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const runner = fileURLToPath(new URL("./run.mjs", import.meta.url))
  return (storage, stage = "abhyas") =>
    JSON.parse(
      execFileSync(process.execPath, [runner, stage, storage], {
        cwd: root,
        encoding: "utf8",
        env: {
          PATH: process.env.PATH,
          HOME: root,
          ALCHEMY_TELEMETRY_DISABLED: "1",
        },
      }),
    )
}

function configuration(resources, enableMedia) {
  return convertV4MiniflareOptions({
    compatibilityDate: "2026-12-01",
    modules: true,
    scriptPath: "runtime.mjs",
    d1Databases: { DB: resources.database },
    r2Buckets: enableMedia ? { MEDIA: resources.media } : {},
  })
}

test("after provisioning stops, the old release takes enquiries and a fresh process can resume", async (t) => {
  const provision = operator(t)
  const base = provision("database").resources
  const mf = new Miniflare(configuration(base, false))
  t.after(() => mf.dispose())
  const firstAttempt = provision("with-media")
  const pending = await mf.dispatchFetch("https://abhyas.example/", {
    method: "POST",
    body: "Group of five",
  })
  assert.equal(pending.status, 200)
  const retry = provision("with-media")
  assert.ok(firstAttempt.resources.media)
  assert.equal(retry.resources.media, firstAttempt.resources.media)
  assert.equal(retry.resources.database, base.database)
  await mf.setOptions(configuration(retry.resources, true))
  const live = await mf.dispatchFetch("https://abhyas.example/")
  assert.deepEqual(await live.json(), ["Group of five"])
})

test("disabling media detaches the binding and re-enabling it restores access to the same file", async (t) => {
  const provision = operator(t)
  const storage = provision("with-media").resources
  const mf = new Miniflare(configuration(storage, true))
  t.after(() => mf.dispose())
  const url = "https://abhyas.example/banner"
  const written = await mf.dispatchFetch(url, {
    method: "POST",
    body: "Abhyas retreat",
  })
  assert.equal(await written.text(), "Abhyas retreat")
  await mf.setOptions(configuration(storage, false))
  assert.equal((await mf.dispatchFetch(url)).status, 404)
  await mf.setOptions(configuration(provision("with-media").resources, true))
  assert.equal(await (await mf.dispatchFetch(url)).text(), "Abhyas retreat")
})

test("a plan that drops protected storage stops and leaves the allocation recoverable", (t) => {
  const provision = operator(t)
  const previous = provision("with-media").resources
  assert.deepEqual(provision("database"), { blocked: "ProtectedResource" })
  assert.deepEqual(provision("with-media").resources, previous)
})

test("a preview gets its own resources even when it enables the same modules", (t) => {
  const provision = operator(t)
  const live = provision("with-media").resources
  const preview = provision("with-media", "abhyas-preview").resources
  assert.notEqual(preview.media, live.media)
  assert.notEqual(preview.database, live.database)
})
