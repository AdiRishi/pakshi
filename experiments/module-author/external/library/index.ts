import { Access } from "@pakshi-lab/access/services"
import { Effect, Schema } from "effect"
import { Rpc, RpcGroup } from "effect/rpc"

const courses = ["course-recording", "guided-programme"]

export const api = RpcGroup.make(
  Rpc.make("nextSession", { success: Schema.DateFromString }),
  Rpc.make("current", { success: Schema.Array(Schema.String) }),
)

export const handlers = api.toLayer({
  nextSession: () => Effect.succeed(new Date("2027-01-01T09:00:00Z")),
  current: () => Access.use((access) => Effect.filter(courses, access.has)),
})
