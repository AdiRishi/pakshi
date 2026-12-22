import { putWorkerScript } from "@alchemy.run/cloudflare/Workers/WorkerProvider"
import { fromApiToken } from "@distilled.cloud/cloudflare/Credentials"
import { Effect, Redacted } from "effect"
import * as FetchHttpClient from "effect/http/FetchHttpClient"
import assert from "node:assert/strict"
import test from "node:test"

test("the platform upload sends the environment identity to the SDK entrypoint", async () => {
  let received
  const transport = async (url, init) => {
    const request = new Request(url, init)
    const form = await request.formData()
    const metadata = form.get("metadata")
    received = JSON.parse(
      typeof metadata === "string" ? metadata : await metadata.text(),
    )
    return Response.json({ success: true, result: { id: "abhyas" } })
  }
  await Effect.runPromise(
    putWorkerScript({
      accountId: "local",
      scriptName: "abhyas",
      dispatchNamespace: "sites",
      metadata: {
        mainModule: "site.js",
        bindings: [
          {
            type: "service",
            name: "PAKSHI",
            service: "gateway",
            entrypoint: "Site",
            props: { runtimeId: "abhyas-preview" },
          },
        ],
      },
      files: [
        new File(["export default {}"], "site.js", {
          type: "application/javascript+module",
        }),
      ],
    }).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.provideService(FetchHttpClient.Fetch, transport),
      Effect.provide(
        fromApiToken({
          apiToken: Redacted.make("fixture"),
          apiBaseUrl: "https://api.invalid",
        }),
      ),
    ),
  )
  assert.deepEqual(received.bindings, [
    {
      name: "PAKSHI",
      type: "service",
      service: "gateway",
      entrypoint: "Site",
      props: { runtimeId: "abhyas-preview" },
    },
  ])
})
