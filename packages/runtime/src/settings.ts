import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

export class SettingMissing extends Schema.TaggedError<
  SettingMissing,
  { readonly brand: unique symbol }
>("@repo/runtime/SettingMissing")("SettingMissing", { setting: Schema.String }) {
  override get message() {
    return `${this.setting} has no value. Set it with: pakshi secret set ${this.setting}`;
  }
}

/** The secret values that the owner gave to Pakshi, such as a payment provider's key. */
export class Settings extends Context.Service<
  Settings,
  { readonly get: (name: string) => Effect.Effect<Redacted.Redacted, SettingMissing> }
>()("@repo/runtime/Settings") {
  static readonly layer = (values: Readonly<Record<string, string | undefined>>) =>
    Layer.succeed(Settings, {
      get: (name) => {
        const value = values[name];
        return value ? Effect.succeed(Redacted.make(value)) : new SettingMissing({ setting: name });
      },
    });
}
