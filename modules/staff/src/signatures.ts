import {
  constantTimeEqual,
  makeSignature,
  symmetricEncrypt,
  symmetricDecrypt,
} from "better-auth/crypto";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

/** Marks text as Pakshi's own, for what a browser keeps, and hides what the database counts. */
export class Signatures extends Context.Service<
  Signatures,
  {
    readonly lock: (data: string) => Effect.Effect<string>;
    readonly unlock: (data: string) => Effect.Effect<string>;
    readonly sign: (text: string) => Effect.Effect<string>;
    readonly matches: (text: string, signature: string) => Effect.Effect<boolean>;
  }
>()("@repo/staff/Signatures") {
  static readonly layer = (secret: string) => {
    const sign = (text: string) => Effect.promise(() => makeSignature(text, secret));
    return Layer.succeed(Signatures, {
      lock: (data) => Effect.promise(() => symmetricEncrypt({ key: secret, data })),
      unlock: (data) => Effect.promise(() => symmetricDecrypt({ key: secret, data })),
      sign,
      matches: (text, signature) =>
        Effect.map(sign(text), (right) => constantTimeEqual(right, signature)),
    });
  };
}
