import * as Cloudflare from "@alchemy.run/cloudflare"
import * as Alchemy from "alchemy"
import * as Alchemist from "alchemy/Alchemist"
import { Effect } from "effect"

export function provision(stage: string, media: boolean) {
  const stack = Alchemy.Stack(
    "PakshiExperiment",
    { providers: Cloudflare.providers(), state: Alchemy.localState() },
    Effect.gen(function* () {
      const db = yield* Cloudflare.D1.Database("Site").pipe(
        Alchemy.RemovalPolicy.protect(),
      )
      const bucket = media
        ? yield* Cloudflare.R2.Bucket("Media").pipe(
            Alchemy.RemovalPolicy.protect(),
          )
        : undefined
      return { database: db.databaseId, media: bucket?.bucketName }
    }),
  )
  return Effect.gen(function* () {
    const plan = yield* Alchemist.plan({
      operation: "deploy",
      stage,
      stack,
      dev: true,
    })
    const resources = yield* Alchemist.apply(plan)
    return { summary: plan.summary, resources }
  }).pipe(Effect.provide(Alchemist.layer()), Effect.scoped)
}
