import * as library from "@example/course-library"
import { Layer } from "effect"
import * as access from "./access/runtime.ts"
import * as subscriptions from "./subscriptions/runtime.ts"

const courses = {
  api: library.api,
  handlers: library.handlers.pipe(Layer.provide(access.accessLayer)),
}

export const sites = {
  school: { access, subscriptions, courses },
}
