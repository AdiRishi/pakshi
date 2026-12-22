import assert from "node:assert/strict"
import test from "node:test"
import { scriptName } from "./build/direct.js"
import { inspectInvocation } from "./build/diagnostics.js"

const script = await scriptName("courses.example")
const original = {
  environment: "school",
  script,
  version: "one",
  release: "school-7",
}
const replacement = {
  environment: "abhyas",
  script,
  version: "two",
  release: "abhyas-3",
}
const deployments = [original, replacement]
function invocation(version) {
  return {
    dataset: "cloudflare-workers",
    $metadata: { service: script, requestId: "req-1" },
    $workers: {
      scriptVersion: version ? { id: version } : undefined,
      outcome: "exception",
    },
    message: "Private contact details",
    environment: "abhyas",
  }
}

test("a late failure on a transferred hostname stays with the original environment", () => {
  const event = invocation("one")
  assert.equal(inspectInvocation("abhyas", deployments, event), null)
  assert.deepEqual(inspectInvocation("school", deployments, event), {
    release: "school-7",
    requestId: "req-1",
    outcome: "exception",
  })
})

test("no customer sees an invocation without an unambiguous deployment", () => {
  for (const version of [undefined, "unknown"]) {
    assert.equal(
      inspectInvocation("abhyas", deployments, invocation(version)),
      null,
    )
  }
  const ambiguous = [...deployments, { ...original, version: "two" }]
  assert.equal(inspectInvocation("abhyas", ambiguous, invocation("two")), null)
})

test("a shared request ID cannot bring another site's data into the new site's report", () => {
  const events = [invocation("one"), invocation("two")]
  const report = events
    .map((event) => inspectInvocation("abhyas", deployments, event))
    .filter(Boolean)
  assert.deepEqual(report, [
    { release: "abhyas-3", requestId: "req-1", outcome: "exception" },
  ])
})
