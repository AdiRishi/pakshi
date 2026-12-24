import {
  Database,
  defineJob,
  defineModule,
  Environment,
  handleJob,
  Files,
  Jobs,
  operation,
  Secrets,
  staffOperation,
  staffRequest,
} from "@pakshi/runtime";
import { Context, Effect, Layer, Schema } from "effect";

class Weather extends Context.Service<Weather, { readonly today: Effect.Effect<string> }>()(
  "weather/Weather",
) {}

const Remind = defineJob("remind", Schema.Struct({ day: Schema.DateFromString }));

export const weather = defineModule({
  name: "weather",
  options: Schema.Struct({ town: Schema.String }),
  provides: [Weather],
  layer: ({ town }) => Layer.succeed(Weather, { today: Effect.succeed(town) }),
  make: () =>
    Effect.gen(function* () {
      yield* Weather;
      return {};
    }),
});

export const walks = defineModule({
  name: "walks",
  options: Schema.Struct({}),
  needs: [Weather],
  permissions: { manage: { label: "Manage walks" } },
  make: () =>
    Effect.gen(function* () {
      const { today } = yield* Weather;
      const jobs = yield* Jobs;
      yield* Database;
      yield* Environment;
      return {
        site: { forecast: operation(Schema.Null, Schema.String, () => today) },
        staff: {
          remind: staffOperation({
            permission: "manage",
            input: Schema.Struct({ day: Schema.DateFromString }),
            output: Schema.Null,
            run: ({ day }) => Effect.as(jobs.send(Remind, { day }), null),
          }),
        },
        jobs: [handleJob(Remind, ({ payload }) => Effect.log(payload.day.getTime()))],
      };
    }),
});

export const maps = defineModule({
  name: "maps",
  options: Schema.Struct({}),
  permissions: { read: { label: "See maps" }, draw: { label: "Draw maps" } },
  make: () =>
    Effect.gen(function* () {
      const files = yield* Files;
      const key: string = yield* (yield* Secrets).get("KEY", Schema.NonEmptyString, "the map key");
      return {
        staffHttp: {
          sheet: staffRequest({
            permission: ["read", "draw"],
            run: () =>
              Effect.map(files.get(key), (file) => new Response(file && "Sheet", { status: 200 })),
          }),
        },
      };
    }),
});

defineModule({
  name: "wrong-request",
  options: Schema.Struct({}),
  permissions: { read: { label: "See maps" } },
  make: () =>
    // @ts-expect-error A raw request only uses the module's own permissions, too.
    Effect.succeed({
      staffHttp: {
        sheet: staffRequest({
          permission: ["read", "draw"],
          run: () => Effect.succeed(new Response()),
        }),
      },
    }),
});

defineModule({
  name: "undeclared",
  options: Schema.Struct({}),
  // @ts-expect-error A module must declare the services it uses.
  make: () => Effect.as(Weather, {}), // oxlint-disable-line effecttsgo/missing-effect-context -- This module is wrong on purpose.
});

// @ts-expect-error A module must build the services it provides.
defineModule({
  name: "weather",
  options: Schema.Struct({}),
  provides: [Weather],
  make: () => Effect.succeed({}),
});

defineModule({
  name: "typo",
  options: Schema.Struct({}),
  permissions: { manage: { label: "Manage" } },
  make: () =>
    // @ts-expect-error Staff operations only use the module's own permissions.
    Effect.succeed({
      staff: {
        open: staffOperation({
          permission: "mange",
          input: Schema.Null,
          output: Schema.Null,
          run: () => Effect.succeed(null),
        }),
      },
    }),
});

defineModule({
  name: "wrong-payload",
  options: Schema.Struct({}),
  make: () =>
    Effect.gen(function* () {
      const jobs = yield* Jobs;
      return {
        site: {
          remind: operation(Schema.Null, Schema.Null, () =>
            // @ts-expect-error The payload must match the job.
            Effect.as(jobs.send(Remind, { day: "Monday" }), null),
          ),
        },
      };
    }),
});

defineModule({
  name: "broken-promise",
  options: Schema.Struct({}),
  provides: [Weather],
  // @ts-expect-error The layer must supply every service the module offers.
  layer: () => Layer.empty,
  make: () => Effect.succeed({}),
});
