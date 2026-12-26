import { organization } from "@repo/cloud-contract/organization";
import { isEmailAddress, isEmailDomain } from "@repo/definition/values";
import { Hostname } from "@repo/deploy";
import { Prompt } from "effect/cli";
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stdio from "effect/Stdio";
import * as Stream from "effect/Stream";

import { Organization } from "../hosted-workers.ts";

export class HostError extends Schema.TaggedError<HostError, { readonly brand: unique symbol }>(
  "@pakshi/cli/HostError",
)("HostError", { message: Schema.String, advice: Schema.optionalKey(Schema.String) }) {}

const permissions = [
  "Workers Scripts",
  "Workers KV Storage",
  "Workers R2 Storage",
  "Vectorize",
  "Artifacts",
  "Email Sending",
  "Workers Routes",
  "DNS",
  "SSL and Certificates",
];
const reads = ["Workers Observability", "Zone"];

export const tokenFor = Effect.fnUntraced(function* (name: string) {
  const token = yield* Config.Redacted("CLOUDFLARE_API_TOKEN").pipe(Config.withDefault(null));
  if (token && Redacted.value(token).trim()) return token;
  const groups = [...permissions, ...reads].map((title) => ({
    key: title.toLowerCase().replaceAll(" ", "_"),
    type: reads.includes(title) ? "read" : "edit",
  }));
  const link = `https://dash.cloudflare.com/?to=/:account/api-tokens&permissionGroupKeys=${encodeURIComponent(JSON.stringify(groups))}&name=${name}`;
  yield* Console.error(
    [
      "Create an account token for Pakshi. Limit its zone permissions to the domain you will use.",
      link,
      `Allow edits to ${permissions.join(", ")}. Allow reads of ${reads.join(" and ")}.`,
      "Only the engine keeps the token. Set CLOUDFLARE_API_TOKEN to run the command without typing it again.",
    ].join("\n"),
  );
  if (!(yield* (yield* Stdio.Stdio).stdinIsTerminal))
    return yield* new HostError({ message: "Set CLOUDFLARE_API_TOKEN and run the command again." });
  const secret = yield* Prompt.run(Prompt.Hidden({ message: "Cloudflare account token" }));
  if (!Redacted.value(secret)) return yield* new HostError({ message: "The token was empty." });
  return secret;
});

export const questions = Effect.gen(function* () {
  const stdio = yield* Stdio.Stdio;
  const terminal = yield* stdio.stdinIsTerminal;
  const lines = yield* Effect.cached(
    Stream.mkString(Stream.decodeText(stdio.stdin)).pipe(
      Effect.map((text) => text.split(/\r?\n/u)),
    ),
  );
  return Effect.fnUntraced(function* (message: string) {
    if (terminal) return (yield* Prompt.run(Prompt.String({ message }))).trim();
    const answer = (yield* lines).shift();
    if (answer === undefined)
      return yield* new HostError({
        message: `Run this in a terminal to answer the question "${message}".`,
      });
    return answer.trim();
  });
});

export const administrator = (text: string) =>
  isEmailAddress(text)
    ? Effect.succeed(text.toLowerCase())
    : Effect.fail(
        new HostError({ message: "Use a complete email address for the administrator." }),
      );

export const askDomains = Effect.fnUntraced(function* (ask: Effect.Success<typeof questions>) {
  const domains = (yield* ask(
    "Which email domains may sign in? Separate them with commas, as in acme.com, acme.org",
  ))
    .toLowerCase()
    .split(/\s*,\s*/u);
  if (!Schema.is(Schema.NonEmptyArray(Hostname.check(Schema.makeFilter(isEmailDomain))))(domains))
    return yield* new HostError({ message: "Give one or more email domains, such as acme.com." });

  return domains;
});

export const askOrganization = Effect.fnUntraced(function* (ask: Effect.Success<typeof questions>) {
  const sitesDomain = (yield* ask("Which domain will you use just for Pakshi?")).toLowerCase();
  if (!Schema.is(Hostname)(sitesDomain))
    return yield* new HostError({
      message: "Give a domain such as acme-sites.com, without https://.",
    });
  const name = yield* ask("What is your organization's name?");
  if (!Schema.is(Organization.fields.name)(name))
    return yield* new HostError({
      message: "Use 1 to 60 characters for the name, without < or >.",
    });
  const domains = yield* askDomains(ask);
  return {
    sitesDomain,
    values: { name, domains, email: `pakshi@mail.${sitesDomain}`, look: organization.look },
  };
});

export const confirm = Effect.fnUntraced(function* (
  ask: Effect.Success<typeof questions>,
  name: string,
  what: string,
) {
  yield* Console.error(what);
  if ((yield* ask(`Type ${name} to go ahead`)) !== name)
    return yield* new HostError({ message: "Nothing was changed." });
});
