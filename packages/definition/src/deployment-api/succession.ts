import * as Schema from "effect/Schema";

export const SuccessionId = Schema.String.check(Schema.isUUID());

/** Only the hosting installation can send these decisions to a live Studio. */
export const Succession = Schema.Struct({
  id: SuccessionId,
  ownership: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  decision: Schema.Union([
    Schema.Struct({
      kind: Schema.Literal("request"),
      email: Schema.String,
      displaced: Schema.NullOr(Schema.String),
    }),
    Schema.Struct({ kind: Schema.Literals(["read", "object", "cancel"]) }),
    Schema.Struct({ kind: Schema.Literal("invite"), previous: Schema.NullOr(SuccessionId) }),
    Schema.Struct({ kind: Schema.Literal("finish"), invitation: SuccessionId }),
  ]),
});

export const SuccessionResult = Schema.Union([
  Schema.Struct({ state: Schema.Literals(["absent", "frozen", "changed"]) }),
  Schema.Struct({ state: Schema.Literal("completed"), member: Schema.String, at: Schema.Int }),
  Schema.Struct({
    state: Schema.Literal("pending"),
    contacts: Schema.Array(Schema.String),
    invitation: Schema.NullOr(
      Schema.Struct({
        id: SuccessionId,
        expiresAt: Schema.Int,
        accepted: Schema.Boolean,
        url: Schema.optionalKey(Schema.String),
      }),
    ),
  }),
]);
