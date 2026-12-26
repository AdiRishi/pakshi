import { staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { Collections } from "../schema/collections.ts";
import { forStaff } from "../texts/staff/index.ts";

/** For a job that should tell somebody about an answer. Staff see it as failed, and can look themselves. */
export const goneForm = (form: string) =>
  staffRefusal("not_found", forStaff.said("job.goneForm", { form }), { collection: form });

export const findForm = Effect.fnUntraced(function* (name: string) {
  const form = (yield* (yield* Collections).all).get(name);
  return form ?? (yield* goneForm(name));
});
