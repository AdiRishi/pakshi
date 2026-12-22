import { Schema } from "effect"
import { Rpc, RpcGroup } from "effect/rpc"

export const api = RpcGroup.make(
  Rpc.make("has", { payload: Schema.String, success: Schema.Boolean }),
)
