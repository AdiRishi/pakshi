import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export class InvalidJobsConfig extends Schema.TaggedError<
  InvalidJobsConfig,
  { readonly brand: unique symbol }
>()("InvalidJobsConfig", {
  message: Schema.String,
}) {}

export interface Delivery<A> {
  readonly deliveryId: string;
  readonly attempt: number;
  readonly payload: A;
}

export interface Handler {
  readonly name: string;
  readonly version: number;
  dispatch(
    delivery: Delivery<string>,
  ): Effect.Effect<void, "Invalid event payload" | "Handler failed">;
}

export function defineHandler<S extends Schema.ConstraintDecoder<unknown>, E>(options: {
  readonly name: string;
  readonly version: number;
  readonly schema: S;
  readonly run: (delivery: Delivery<S["Type"]>) => Effect.Effect<void, E>;
}): Handler {
  const decode = Schema.decodeOption(Schema.fromJsonString(options.schema), {
    onExcessProperty: "error",
  });
  return {
    name: options.name,
    version: options.version,
    dispatch: Effect.fnUntraced(function* ({ deliveryId, attempt, payload }) {
      const event = decode(payload);
      if (Option.isNone(event)) return yield* Effect.fail("Invalid event payload" as const);
      yield* Effect.mapError(
        options.run({ deliveryId, attempt, payload: event.value }),
        () => "Handler failed" as const,
      );
    }),
  };
}
