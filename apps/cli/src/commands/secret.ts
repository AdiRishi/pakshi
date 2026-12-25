import * as Site from "@repo/deploy";
import { Prompt } from "effect/cli";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stdio from "effect/Stdio";
import * as Stream from "effect/Stream";

import { findBuild } from "../build.ts";
import { withSite } from "../with-site.ts";

export class SecretRefused extends Schema.TaggedError<
  SecretRefused,
  { readonly brand: unique symbol }
>("@pakshi/cli/SecretRefused")("SecretRefused", { message: Schema.String }) {}

const checkName = (name: string) =>
  Schema.decodeEffect(Site.SecretName)(name).pipe(
    Effect.mapError(
      ({ message }) => new SecretRefused({ message: `${name} can't be a secret. ${message}.` }),
    ),
  );

/** Never an argument, because shells and logs remember those. */
const readValue = Effect.fnUntraced(function* (name: string) {
  const stdio = yield* Stdio.Stdio;
  const value = (yield* stdio.stdinIsTerminal)
    ? yield* Prompt.run(Prompt.Password({ message: `The value of ${name}` }))
    : Redacted.make((yield* Stream.mkString(Stream.decodeText(stdio.stdin))).trim());
  if (!Redacted.value(value))
    return yield* new SecretRefused({
      message: `${name} got no value. Type it when asked, or pipe it in: pakshi secret set ${name} < file`,
    });
  return value;
});

interface Named {
  readonly name: string;
}

export const setSecret = ({ name }: Named) =>
  withSite((project) =>
    Effect.gen(function* () {
      yield* checkName(name);
      const { definition } = yield* findBuild;
      const value = yield* readValue(name);
      const { reader } = yield* Site.setSecret(project.name, { name, value }, definition.secrets);
      return {
        text: `Saved ${name} for ${reader === "site" ? "the site's own code" : "Pakshi"}.`,
        data: { name, reader },
      };
    }),
  );

export const listSecrets = withSite(({ name }) =>
  Site.listSecrets(name).pipe(
    Effect.map((secrets) => ({
      text:
        [
          ...secrets.site.map((secret) => `${secret} (the site's own code)`),
          ...secrets.runtime.map((secret) => `${secret} (Pakshi)`),
        ].join("\n") || `${name} has no secrets. Save one with \`pakshi secret set <name>\`.`,
      data: secrets,
    })),
  ),
);

export const deleteSecret = ({ name }: Named) =>
  withSite((project) =>
    Effect.gen(function* () {
      if (!(yield* Site.deleteSecret(project.name, yield* checkName(name))))
        return yield* new SecretRefused({
          message: `${project.name} has no secret called ${name}. See them with \`pakshi secret list\`.`,
        });
      return { text: `Deleted ${name}.`, data: { name } };
    }),
  );
