import * as Site from "@repo/deploy";
import { Prompt } from "effect/cli";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stdio from "effect/Stdio";
import * as Stream from "effect/Stream";

import { findBuild } from "../build.ts";
import { describeLive } from "../cloud/deploy.ts";
import { waitUntilDone } from "../cloud/wait.ts";
import { confirmWith } from "../confirm.ts";
import { withSiteOrProject } from "../with-site.ts";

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

const readerIn = (reader: "site" | "runtime") =>
  reader === "site" ? "the site's own code" : "Pakshi";

export const setSecret = Effect.fnUntraced(function* ({ name }: Named) {
  yield* checkName(name);
  const saved = (reader: "site" | "runtime") => ({
    text: `Saved ${name} for ${readerIn(reader)}.`,
    data: { name, reader },
  });
  return yield* withSiteOrProject(
    Effect.fnUntraced(function* (site) {
      const { definition } = yield* findBuild;
      const value = yield* readValue(name);
      const { reader } = yield* Site.setSecret(site.name, { name, value }, definition.secrets);
      return saved(reader);
    }),
    Effect.fnUntraced(function* (project) {
      const { definition } = yield* findBuild;
      const value = Redacted.value(yield* readValue(name));
      const reader = definition.secrets.includes(name) ? "site" : "runtime";
      const { cloud, params } = project;
      const before = yield* cloud.project.status({ params });
      const { missing } = yield* cloud.secrets.set({
        params: { ...params, name },
        payload: { value, reader },
      });
      const after = yield* waitUntilDone(project);
      const { text, data } = saved(reader);
      if (missing.length)
        return {
          text: `${text}\n\nThe last deployment goes on once it also has:\n${Site.setCommands(missing)}`,
          data: { ...data, missingSecrets: missing },
        };
      const waiting = before.refused;
      if (!waiting || after.refused?.reason === waiting.reason) return { text, data };
      // It was the last one that the refused deployment needed, so that went on.
      if (after.refused)
        return { text: `${text}\n\nThe deployment was refused: ${after.refused.reason}`, data };
      if (after.live?.build !== waiting.build) return { text, data };
      const { release } = after.live;
      const live = yield* describeLive(project, before, after, release);
      return {
        text: [
          text,
          `The deployment went on, and release ${release} is live at ${after.address}.`,
          ...live.texts,
        ].join("\n\n"),
        data: { ...data, ...live.data },
      };
    }),
  );
});

export const listSecrets = withSiteOrProject(
  ({ name }) => Effect.map(Site.listSecrets(name), (secrets) => ({ name, secrets })),
  ({ name, cloud, params }) =>
    Effect.map(cloud.secrets.list({ params }), (secrets) => ({ name, secrets })),
).pipe(
  Effect.map(({ name, secrets }) => ({
    text:
      [
        ...secrets.site.map((secret) => `${secret} (the site's own code)`),
        ...secrets.runtime.map((secret) => `${secret} (Pakshi)`),
      ].join("\n") || `${name} has no secrets. Save one with \`npx pakshi secret set <name>\`.`,
    data: secrets,
  })),
);

export const deleteSecret = Effect.fnUntraced(function* ({ name }: Named) {
  yield* checkName(name);
  yield* withSiteOrProject(
    Effect.fnUntraced(function* (site) {
      if (!(yield* Site.deleteSecret(site.name, name)))
        return yield* new SecretRefused({
          message: `${site.name} has no secret called ${name}. See them with \`npx pakshi secret list\`.`,
        });
    }),
    Effect.fnUntraced(function* (project) {
      yield* project.cloud.secrets.delete({ params: { ...project.params, name } });
      yield* waitUntilDone(project);
    }),
  );
  return { text: `Deleted ${name}.`, data: { name } };
});

interface Confirmed {
  readonly confirm: string | null;
}

/** The site's own key, which nobody ever sees. */
export const renewKey = Effect.fnUntraced(function* ({ confirm }: Confirmed) {
  const check = (site: string) =>
    confirmWith(confirm, {
      site,
      command: "npx pakshi secret renew",
      what: `sign out all visitors and staff of ${site}, and staff would have to connect their authenticator apps again`,
    });
  const name = yield* withSiteOrProject(
    ({ name }) => Effect.as(Effect.andThen(check(name), Site.renewKey(name)), name),
    ({ name, cloud, params }) =>
      Effect.as(Effect.andThen(check(name), cloud.secrets.renewKey({ params })), name),
  );
  return {
    text: `${name} has another key now. Everybody has to sign in again, and staff connect their authenticator apps again. Links for signing in that you made before don't work any more.`,
    data: { name },
  };
});
