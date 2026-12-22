import assert from "node:assert/strict"
import test from "node:test"
import { model, route, project } from "./project.mjs"
import { editor } from "./language-server.mjs"

test(
  "an unsaved field rename updates editor suggestions and flags stale reads and writes without code generation",
  { timeout: 12000 },
  async (t) => {
    const site = await project(t)
    const ts = await editor(t, site, route, [model])
    const routeText = await site.read(route)
    const prefix = routeText.slice(
      0,
      routeText.indexOf("course.title") + "course.".length,
    )
    assert.deepEqual(await ts.fields(prefix), [
      "id",
      "published",
      "startsAt",
      "title",
      "version",
    ])
    assert.deepEqual(await ts.diagnostics(), [])
    await ts.edit(
      model,
      (await site.read(model)).replace("title:", "headline:"),
    )
    assert.deepEqual(await ts.fields(prefix), [
      "headline",
      "id",
      "published",
      "startsAt",
      "version",
    ])
    const stale = await ts.diagnostics()
    t.diagnostic(stale.map((d) => d.message).join("\n"))
    assert.ok(stale.some((d) => d.code === 2339))
    assert.ok(stale.some((d) => d.code === 2353))
    await ts.edit(
      route,
      (await site.read(route)).replaceAll("title", "headline"),
    )
    assert.deepEqual(await ts.diagnostics(), [])
  },
)
