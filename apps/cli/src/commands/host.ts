import { execFile } from "node:child_process";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

import { isEmailDomain } from "@repo/definition/values";
import {
  Account,
  addDomain,
  Cloudflare,
  Credentials,
  deploySite,
  linkForAccount,
  planDeployment,
  Progress,
  readBuild,
  setSecret,
} from "@repo/deploy";
import { at, call, FileHash } from "@repo/deploy/shared";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { checkAccount, installed, createDirectory, zonesOfToken } from "../host/account.ts";
import { checkDomain } from "../host/domain.ts";
import {
  administrator,
  askDomains,
  askOrganization,
  confirm,
  HostError,
  questions,
  tokenFor,
} from "../host/questions.ts";
import { prepareHosted } from "../hosted.ts";
import type { Answer } from "../output.ts";
import { readRuntime } from "../runtime.ts";
import { cf } from "../sign-in.ts";

const { HOME, PATH } = process.env;
const publish = (folder: string, account: string, token: Redacted.Redacted, first: boolean) =>
  Effect.tryPromise({
    try: async (signal) => {
      const args = [cf, "deploy", "--prebuilt"];
      if (first) {
        await writeFile(join(folder, "engine.env"), "TOKEN=$CLOUDFLARE_API_TOKEN\n");
        args.push("--secrets-file", "engine.env");
      }
      await promisify(execFile)(process.execPath, args, {
        signal,
        cwd: folder,
        env: {
          HOME,
          PATH,
          CI: "1",
          CLOUDFLARE_ACCOUNT_ID: account,
          CLOUDFLARE_API_TOKEN: Redacted.value(token),
        },
      });
    },
    catch: () =>
      new HostError({
        message: `Cloudflare couldn't publish the ${basename(folder)}. Check the token and the account's Workers for Platforms and R2 subscriptions.`,
      }),
  });

const giveLink = Effect.fnUntraced(function* (website: string, address: string, email: string) {
  // Opening the website applies the administrator invitation, even for an external address.
  yield* Effect.tryPromise({
    try: async (signal) => {
      const response = await fetch(address, {
        signal,
        headers: { Origin: address },
        redirect: "manual",
      });
      if (response.status >= 400) throw new Error();
      await response.body?.cancel();
    },
    catch: () =>
      new HostError({
        message: `The website didn't open at ${address}.`,
      }),
  });
  const { url, expiresAt } = yield* linkForAccount(website, email);
  const file = yield* Effect.tryPromise({
    try: async () => {
      const folder = await mkdtemp(join(tmpdir(), "pakshi-"));
      const path = join(folder, "sign-in.html");
      await writeFile(
        path,
        `<!doctype html><meta name="referrer" content="no-referrer"><a href="${url.replaceAll("&", "&amp;").replaceAll('"', "&quot;")}">Sign in to Pakshi</a>`,
        { mode: 0o600 },
      );
      return pathToFileURL(path).href;
    },
    catch: () =>
      new HostError({ message: "Couldn't save the private link in the temporary folder." }),
  });
  const until = new Date(expiresAt).toISOString();
  return {
    text: `Open this private file to sign in as ${email}. The link works once, until ${until}. Delete the file afterwards.\n${file}`,
    data: { file, expiresAt: until },
  };
});

type Action =
  | { kind: "host"; approvals: readonly string[] | null }
  | { kind: "admin"; email: string }
  | { kind: "token" };

const run = Effect.fnUntraced(function* (prefix: string, action: Action, token: Redacted.Redacted) {
  const { account, zones } = yield* zonesOfToken;
  const work = Effect.gen(function* () {
    yield* Console.error(`Checking ${prefix} in Cloudflare account ${account}.`);
    const saved = yield* installed(prefix);
    if (!saved && action.kind !== "host")
      return yield* new HostError({
        message: `This account has no installation called ${prefix}.`,
      });
    const ask = yield* questions;
    const answers = saved ?? (yield* askOrganization(ask));
    const { sitesDomain } = answers;
    let values = answers.values;
    if (action.kind === "host" && saved && !values.domains.every(isEmailDomain)) {
      yield* Console.error("The saved sign-in domains include an invalid email domain.");
      values = { ...values, domains: yield* askDomains(ask) };
    }
    const [{ directory, website, live, main }, domain] = yield* Effect.all(
      [checkAccount(prefix, saved), checkDomain(zones, sitesDomain, prefix, !!saved)],
      { concurrency: 2 },
    );
    if (saved && saved.domainsZone !== domain.domainsZone)
      return yield* new HostError({
        message:
          "The zone no longer matches the one used to install Pakshi. Check the token and zone before continuing.",
      });
    const address = `https://${domain.hostname}`;
    const engine = `${prefix}-engine`;
    if (action.kind === "token") {
      yield* confirm(ask, prefix, `Give ${engine} this new token for ${address}.`);
      yield* call({
        doing: "replace the engine's token",
        permission: "Workers Scripts: Edit",
        method: "PUT",
        path: at`/accounts/${account}/workers/scripts/${engine}/secrets`,
        body: { type: "secret_text", name: "TOKEN", text: Redacted.value(token) },
        answer: Schema.Unknown,
      }).pipe(
        Effect.mapError(
          () =>
            new HostError({
              message:
                "Cloudflare didn't confirm the replacement. Keep the old token and try again.",
            }),
        ),
      );
      return {
        text: `The engine for ${address} has the new token. Before you revoke the old one, deploy a site with a new search index to check that this token can create it.`,
        data: { address },
      };
    }

    let admin: string | null = null;
    if (action.kind === "admin") {
      if (!live || main !== address)
        return yield* new HostError({
          message: "Finish installing Pakshi before adding an administrator.",
          advice: `Run \`npx @pakshi/cli host --name ${prefix}\`.`,
        });
      admin = yield* administrator(action.email);
    } else if (!live || main !== address)
      admin = yield* administrator(yield* ask("What is the first administrator's email address?"));
    if (!saved) {
      yield* confirm(
        ask,
        prefix,
        [
          `Install Pakshi for ${values.name} at ${address}. ${admin} will be an administrator.`,
          `Cloudflare will host the sites, Studio, storage and email under ${sitesDomain}. Charges can apply.`,
          domain.domainsZone
            ? "Use this zone only for Pakshi. All customer domains will go to the edge."
            : "This is a subdomain. You need a wildcard certificate for it. Customer domains are unavailable.",
          "Sites share a domain. Use __Host- cookies in your own code to keep them separate.",
        ].join("\n"),
      );
    }
    if (admin && saved) {
      yield* confirm(ask, prefix, `Make ${admin} an administrator of ${address}.`);
      if (live)
        yield* setSecret(
          website,
          { name: "ADMINISTRATOR", value: Redacted.make(`${admin}\n${crypto.randomUUID()}`) },
          ["ADMINISTRATOR"],
        );
    }
    if (action.kind === "host") {
      const directoryId = directory ?? (yield* createDirectory(prefix));
      const folder = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
      const prepared = yield* Effect.tryPromise({
        try: () =>
          prepareHosted(folder, values, {
            account,
            prefix,
            approvedRuntimeAdditions: action.approvals ?? saved?.approvedRuntimeAdditions ?? [],
            directory: directoryId,
            sitesDomain,
            domainsZone: domain.domainsZone,
          }),
        catch: () =>
          new HostError({
            message:
              "This copy of Pakshi couldn't prepare its hosted Workers. Install @pakshi/cli again.",
          }),
      });
      const build = yield* readBuild(prepared.site);
      yield* Console.error("Publishing the engine and preparing storage for the projects.");
      yield* publish(prepared.engine, account, token, !saved);
      yield* Console.error("Publishing the edge that answers for sites and Studio.");
      yield* publish(prepared.edge, account, token, false);
      yield* Console.error(`Connecting the addresses and enabling email from mail.${sitesDomain}.`);
      yield* domain.connect;
      yield* Console.error(`Publishing the website for ${values.name}.`);
      if (!live && admin) {
        for (const [name, value] of Object.entries({
          SITES_DOMAIN: sitesDomain,
          ADMINISTRATOR: admin,
        }))
          yield* setSecret(
            website,
            { name, value: Redacted.make(value) },
            build.definition.secrets,
          );
      }
      const plan = yield* planDeployment({
        name: website,
        visitors: null,
        services: { ENGINE: engine },
        runtime: yield* readRuntime,
        build,
      });
      yield* deploySite(plan);
      const { ready } = yield* addDomain(website, domain.hostname, { main: true }).pipe(
        Effect.repeat({ while: (result) => !result.ready, times: 2 }),
      );
      if (!ready)
        return yield* new HostError({ message: `Cloudflare is still connecting ${address}.` });
    }
    const link = admin
      ? yield* giveLink(website, address, admin).pipe(
          Effect.mapError(
            (error) =>
              new HostError({
                message: error.message,
                advice: `To get a sign-in link, run \`npx @pakshi/cli host admin ${admin} --name ${prefix}\`.`,
              }),
          ),
        )
      : null;
    return {
      text: [
        `Pakshi for ${values.name} is online at ${address}.`,
        ...(link ? [link.text] : []),
      ].join("\n"),
      data: { address, ...link?.data },
    } satisfies Answer;
  });
  return yield* work.pipe(Effect.provideService(Account, { id: account }));
});

const command = Effect.fnUntraced(function* (name: string, action: Action) {
  if (!/^[a-z0-9]{1,17}$/u.test(name))
    return yield* new HostError({
      message: "Use 1 to 17 lowercase letters or digits for the installation name.",
    });
  const token = yield* tokenFor(name);
  return yield* run(name, action, token).pipe(
    Effect.scoped,
    Effect.provideService(Progress, (step) => Console.error(`${step} ...`)),
    Effect.provide(Cloudflare.layer),
    Effect.provideService(Credentials, { token: Effect.succeed(token) }),
    Effect.provide(FetchHttpClient.layer),
    Effect.mapError((error) => {
      let reason = error.message;
      if (error._tag === "PermissionMissing")
        reason = `The account token needs "${error.permission}" to ${error.doing}.`;
      if (error._tag === "SignInNeeded") reason = `${error.reason} Check the account token.`;
      const advice = error instanceof HostError ? error.advice : undefined;
      return new HostError({
        message: `${reason.replaceAll(Redacted.value(token), "[hidden]")} ${advice ?? "Run the same command again to continue."}`,
      });
    }),
  );
});

export const host = Effect.fnUntraced(function* ({
  name,
  approvedRuntimeAdditions: list = null,
}: {
  name: string;
  approvedRuntimeAdditions?: string | null;
}) {
  if (list === null) return yield* command(name, { kind: "host", approvals: null });
  const approvals = list === "none" ? [] : list.toLowerCase().split(/\s*,\s*/u);
  if (!Schema.is(Schema.Array(FileHash))(approvals))
    return yield* new HostError({
      message:
        "Give --approved-runtime-additions the full SHA-256 hashes of reviewed added-modules.js files, separated by commas, or none to clear approvals.",
    });
  return yield* command(name, { kind: "host", approvals });
});
export const recover = ({ name, email }: { name: string; email: string }) =>
  command(name, { kind: "admin", email });
export const replaceToken = ({ name }: { name: string }) => command(name, { kind: "token" });
