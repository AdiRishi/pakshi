import assert from "node:assert/strict"
import { execFileSync, fork } from "node:child_process"
import { once } from "node:events"
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { after, before, test } from "node:test"
import { setTimeout as delay } from "node:timers/promises"

const root = mkdtempSync(join(tmpdir(), "abhyas-"))
const env = { PATH: process.env.PATH, HOME: root, CI: "true" }

before(() => {
  for (const file of [
    "package.json",
    "pnpm-lock.yaml",
    "tsconfig.json",
    "cloudflare.config.ts",
    "vite.config.ts",
    "src",
    "runtime.mjs",
    "run.mjs",
  ])
    cpSync(file, join(root, file), { recursive: true })
  symlinkSync(resolve("node_modules"), join(root, "node_modules"), "dir")
  for (const [binary, ...args] of [["cf", "build"], ["tsc"]]) {
    execFileSync(resolve("node_modules/.bin", binary), args, {
      cwd: root,
      env,
    })
  }
})

after(() => rmSync(root, { recursive: true, force: true }))

async function start(t, ...args) {
  const child = fork(join(root, "run.mjs"), args, { cwd: root, env })
  const exited = once(child, "exit")
  async function close() {
    if (child.connected) child.disconnect()
    const [code] = await exited
    assert.equal(code, 0)
  }
  t.after(close)
  const [ready] = await Promise.race([
    once(child, "message", { signal: AbortSignal.timeout(30000) }),
    exited.then(([code]) => {
      throw new Error("Local environment stopped before readiness: " + code)
    }),
  ])
  const authorization = readFileSync(ready.headerFile, "utf8").split(": ")[1]
  return {
    ...ready,
    authorization,
    close,
    async submit(id, message) {
      return fetch(new URL("enquiries", ready.site), {
        method: "POST",
        headers: { "Idempotency-Key": id },
        body: new URLSearchParams({ message }),
      })
    },
    async inbox() {
      const response = await fetch(ready.staff, { headers: { authorization } })
      assert.equal(response.status, 200)
      return response.json()
    },
  }
}

test("a development enquiry survives restart and a retry keeps its original receipt", async (t) => {
  const first = await start(t)
  const initial = await first.submit("pune", "Six places")
  assert.deepEqual(await initial.json(), { id: "pune" })
  await first.close()
  const restarted = await start(t)
  assert.deepEqual(await restarted.inbox(), [
    { id: "pune", message: "Six places" },
  ])
  const retry = await restarted.submit("pune", "Six places")
  assert.deepEqual(await retry.json(), { id: "pune" })
  assert.deepEqual(await restarted.inbox(), [
    { id: "pune", message: "Six places" },
  ])
})

test("two copies of the same build can accept the same key into independent inboxes", async (t) => {
  const a = await start(t, "--built", "--fresh")
  const b = await start(t, "--built", "--fresh")
  const responses = await Promise.all([
    a.submit("first", "London"),
    b.submit("first", "Pune"),
  ])
  for (const response of responses) assert.equal(response.status, 200)
  assert.deepEqual(await a.inbox(), [{ id: "first", message: "London" }])
  assert.deepEqual(await b.inbox(), [{ id: "first", message: "Pune" }])
})

test("a verification run rejects a different run's staff credential", async (t) => {
  const a = await start(t, "--built", "--fresh")
  const b = await start(t, "--built", "--fresh")
  const response = await fetch(b.staff, {
    headers: { authorization: a.authorization },
  })
  assert.equal(response.status, 401)
  assert.deepEqual(await b.inbox(), [])
})

test("closing a disposable run removes its state and local credentials", async (t) => {
  const app = await start(t, "--built", "--fresh")
  assert.equal((await app.submit("pune", "Three places")).status, 200)
  await app.close()
  assert.equal(existsSync(dirname(app.headerFile)), false)
})

test("editing a running site keeps its inbox and leaves the built site unchanged", async (t) => {
  const page = join(root, "src/routes/index.tsx")
  const original = readFileSync(page, "utf8")
  const dev = await start(t, "--fresh")
  const built = await start(t, "--built", "--fresh")
  const receipt = await dev.submit("team", "Six places")
  assert.equal(receipt.status, 200)
  const read = async (app) => (await fetch(app.site)).text()
  assert.match(await read(dev), /Group request/)
  try {
    writeFileSync(page, original.replace("Group request", "Team size"))
    const deadline = Date.now() + 5000
    while (!(await read(dev)).includes("Team size")) {
      assert.ok(Date.now() < deadline, "The development site did not reload")
      await delay(100)
    }
    assert.match(await read(built), /Group request/)
    assert.deepEqual(await dev.inbox(), [{ id: "team", message: "Six places" }])
    assert.deepEqual(await built.inbox(), [])
  } finally {
    writeFileSync(page, original)
  }
})
