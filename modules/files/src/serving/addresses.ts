import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";

import type { Call } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

/** What the end of a private address says. */
export const Proof = Schema.Struct({
  until: Schema.FiniteFromString.check(Schema.isInt()),
  proof: Schema.Uint8ArrayFromBase64Url,
});

/** The addresses of files, and who may open a private one. */
export class Addresses extends Context.Service<
  Addresses,
  {
    readonly makePublic: (file: { readonly public_id: string; readonly name: string }) => string;
    /** Without a visitor or a member of staff it has no proof, so it opens for nobody. */
    readonly makePrivate: (
      file: { readonly id: string; readonly name: string },
      call: Call["Service"],
    ) => Effect.Effect<string>;
    readonly allows: (
      id: string,
      proof: typeof Proof.Type,
      call: Call["Service"],
    ) => Effect.Effect<boolean>;
  }
>()("@repo/files/Addresses") {
  static readonly layer = (secret: Redacted.Redacted) => Layer.succeed(Addresses, make(secret));
}

const worksFor = 3_600_000;

/** The name is only there for people. The router refuses long ones. */
const pathOf = (id: string, name: string) =>
  `/pakshi/files/${id}/${name.replaceAll(/[^\w.-]+/gu, "-").slice(-80)}`;

/** Everything that the browser can prove, the strongest first. A guest who signs in stays a guest. */
const holdersOf = ({ visitor, staff }: Call["Service"]) => [
  ...(staff ? [`staff:${staff.id}`] : []),
  ...(visitor?.session ? [`session:${visitor.session}`] : []),
  ...(visitor?.guest ? [`guest:${visitor.guest}`] : []),
];

const make = (secret: Redacted.Redacted) => {
  // The secret has other uses, and a key of its own keeps a proof from being valid there.
  const key = new Uint8Array(hkdfSync("sha256", Redacted.value(secret), "", "pakshi files", 32));
  const sign = (id: string, until: number, holder: string) =>
    createHmac("sha256", key)
      .update(JSON.stringify([id, until, holder]))
      .digest();

  return Addresses.of({
    makePublic: ({ public_id, name }) => pathOf(public_id, name),
    makePrivate: Effect.fnUntraced(function* ({ id, name }, call) {
      const [holder] = holdersOf(call);
      if (holder === undefined) return pathOf(id, name);
      if (holder.startsWith("guest:")) call.rememberGuest();
      const until = (yield* Clock.currentTimeMillis) + worksFor;
      return `${pathOf(id, name)}?until=${until}&proof=${sign(id, until, holder).toString("base64url")}`;
    }),
    allows: Effect.fnUntraced(function* (id, { until, proof }, call) {
      if ((yield* Clock.currentTimeMillis) >= until) return false;
      return holdersOf(call).some((holder) => {
        const right = sign(id, until, holder);
        return right.byteLength === proof.byteLength && timingSafeEqual(right, proof);
      });
    }),
  });
};
