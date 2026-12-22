import { Schema } from "effect"
import { Rpc, RpcGroup } from "effect/rpc"

export const Status = Schema.Literals(["active", "expired", "none"])

export const api = RpcGroup.make(Rpc.make("current", { success: Status }))
