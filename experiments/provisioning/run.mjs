import { Effect } from "effect"
import { provision } from "./stack.ts"

const [stage, storage] = process.argv.slice(2)
const result = await Effect.runPromise(
  provision(stage, storage === "with-media").pipe(
    Effect.catchTag("ProtectedResource", (error) =>
      Effect.succeed({ blocked: error._tag }),
    ),
  ),
)
process.stdout.write(JSON.stringify(result))
