import { day, hour } from "@repo/definition/time";
import { type Call, deriveKey, isSignedBy, sign } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

/** What the end of a private address says. */
export const Proof = Schema.Struct({
  until: Schema.FiniteFromString.check(Schema.isInt()),
  proof: Schema.String,
});

/** The addresses of files, and who may open a private one. */
export class Addresses extends Context.Service<
  Addresses,
  {
    readonly makePublic: (file: { readonly public_id: string; readonly name: string }) => string;
    /** For a private file. Whoever opens it is asked each time whether they may. */
    readonly makeLasting: (file: { readonly id: string; readonly name: string }) => string;
    /** Without a browser or a member of staff it has no proof, so it opens for nobody. */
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

/** What the site's code gives a visitor works for a day, because a page stays open and a film is long. */
const worksFor = (staff: Call["Service"]["staff"]) => (staff ? hour : day);

/** The name is only there for people. The router refuses long ones. */
const pathOf = (id: string, name: string) =>
  `/pakshi/files/${id}/${name.replaceAll(/[^\w.-]+/gu, "-").slice(-80)}`;

/** Which file a link opens, whatever it was called when somebody copied it. */
export const publicIdIn = (link: string) =>
  /^(?:https?:\/\/[^/]+)?\/pakshi\/files\/([\w-]+)\//u.exec(link)?.[1];

/** Everything that the browser can prove, the strongest first. A guest who signs in stays a guest. */
const holdersOf = ({ browser, staff }: Call["Service"]) => [
  ...(staff ? [`staff:${staff.id}`] : []),
  ...(browser?.session ? [`session:${browser.session}`] : []),
  ...(browser?.guest ? [`guest:${browser.guest}`] : []),
];

const make = (secret: Redacted.Redacted) => {
  const key = deriveKey(secret, "files");
  const claim = (id: string, until: number, holder: string) => JSON.stringify([id, until, holder]);

  return Addresses.of({
    makePublic: ({ public_id, name }) => pathOf(public_id, name),
    makeLasting: ({ id, name }) => pathOf(id, name),
    makePrivate: Effect.fnUntraced(function* ({ id, name }, call) {
      const [holder] = holdersOf(call);
      if (holder === undefined) return pathOf(id, name);
      if (holder.startsWith("guest:")) call.rememberGuest();
      const until = (yield* Clock.currentTimeMillis) + worksFor(call.staff);
      return `${pathOf(id, name)}?until=${until}&proof=${sign(key, claim(id, until, holder))}`;
    }),
    allows: Effect.fnUntraced(function* (id, { until, proof }, call) {
      if ((yield* Clock.currentTimeMillis) >= until) return false;
      return holdersOf(call).some((holder) => isSignedBy(key, proof, claim(id, until, holder)));
    }),
  });
};
