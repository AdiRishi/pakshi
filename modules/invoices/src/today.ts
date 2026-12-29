import { dayOf } from "@repo/definition/values";
import { Call } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { IssuerForm } from "./contract/index.ts";

export const todayOf = ({ timeZone }: Pick<IssuerForm, "timeZone">) =>
  Effect.map(Clock.currentTimeMillis, (now) => dayOf(now, timeZone));

export const today = Effect.flatMap(Call, ({ release }) => todayOf(release.definition));
