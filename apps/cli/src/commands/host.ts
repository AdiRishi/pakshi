import { execFile } from "node:child_process";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

import { updateSecret } from "@distilled.cloud/cloudflare/workers";
import { isEmailDomain } from "@repo/definition/values";
import {
  Account,
  addDomain,
  Cloudflare,
  Credentials,
  deploySite,
  findWorker,
  linkForAccount,
  planDeployment,
  Progress,
  readBuild,
  setSecret,
} from "@repo/deploy";
import { call, FileHash, WorkerName } from "@repo/deploy/shared";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { engineToken, hostAccess, type HostAccess } from "../host/access.ts";
import {
  checkAccount,
  checkWebsite,
  installed,
  createDirectory,
  occupied,
  zonesOfToken,
} from "../host/account.ts";
import { cloudflareDiagnostic } from "../host/diagnostics.ts";
import { checkDomain, hostingDomain } from "../host/domain.ts";
import { ensureOutbound } from "../host/outbound.ts";
import {
  administrator,
  askDomains,
  askOrganization,
  confirm,
  HostError,
  questions,
} from "../host/questions.ts";
import { InstallationName, outboundName } from "../hosted-workers.ts";
import { prepareHosted } from "../hosted.ts";
import type { Answer } from "../output.ts";
import { readRuntime } from "../runtime.ts";
import { cf } from "../sign-in.ts";

const { HOME, PATH } = process.env;
const publish = (
  folder: string,
  account: string,
  installer: Redacted.Redacted,
  secret?: Redacted.Redacted,
) =>
  Effect.tryPromise({
    try: async (signal) => {
      const args = [cf, "deploy", "--prebuilt"];
      if (secret) {
        await writeFile(join(folder, "engine.env"), "TOKEN=$PAKSHI_ENGINE_TOKEN\n");
        args.push("--secrets-file", "engine.env");
      }
      await promisify(execFile)(process.execPath, args, {
        signal,
        cwd: folder,
        env: {
          HOME,
          PATH,
          CI: "1",
          XDG_CONFIG_HOME: folder,
          XDG_CACHE_HOME: folder,
          CLOUDFLARE_ACCOUNT_ID: account,
          CLOUDFLARE_API_TOKEN: Redacted.value(installer),
          ...(secret && { PAKSHI_ENGINE_TOKEN: Redacted.value(secret) }),
        },
      });
    },
    catch: (cause) =>
      new HostError({
        message: `Pakshi couldn't confirm publication of the ${basename(folder)}.${cloudflareDiagnostic(cause)}`,
        advice: secret
          ? "Check the engine's TOKEN secret before retrying. Keep the new token if it may already be in use."
          : "Check the Worker's deployment history in Cloudflare before retrying.",
      }),
  });

const giveLink = Effect.fnUntraced(function* (website: string, address: string, email: string) {
  // The home page redirects before the first administrator's invitation has finished.
  yield* Effect.tryPromise({
    try: async (signal) => {
      const response = await fetch(new URL("/sign-in", address), {
        signal,
        headers: { Origin: address },
        redirect: "manual",
      });
      if (!response.ok) throw new Error();
      await response.arrayBuffer();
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
  | {
      kind: "host";
      approvals: readonly string[] | null;
      withoutCustomerDomains: boolean;
      visitsWorker: string | null;
    }
  | { kind: "admin"; email: string }
  | { kind: "token" };

const run = Effect.fnUntraced(function* (prefix: string, action: Action, access: HostAccess) {
  const { account, zones } = yield* zonesOfToken(access.kind === "browser");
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
    const optOut = action.kind === "host" && action.withoutCustomerDomains;
    if (saved?.domainsZone && optOut)
      return yield* new HostError({
        message: "This installation already supports customer domains.",
        advice: "Omit --without-customer-domains to keep them enabled.",
      });
    const domain = yield* hostingDomain(zones, sitesDomain, optOut || saved?.domainsZone === null);
    if (saved && saved.domainsZone !== domain.domainsZone)
      return yield* new HostError({
        message:
          "The zone no longer matches the one used to install Pakshi. Check the token and zone before continuing.",
      });
    const address = `https://${domain.hostname}`;
    const engine = `${prefix}-engine`;
    const target = `Installation ${prefix}, Cloudflare account ${account}, zone ${domain.zone.name} ${domain.zone.id}.`;
    const approve = (what: string) => confirm(ask, prefix, `${target}\n${what}`);
    const tokenUse =
      access.kind === "browser"
        ? [
            "Create an account token for the engine to edit Workers Scripts, R2, AI Search and Artifacts and read Workers Observability.",
            ...(domain.domainsZone
              ? [`Allow it to edit SSL and Certificates for ${sitesDomain}.`]
              : []),
          ].join("\n")
        : "Store the supplied account token in the engine.";
    if (action.kind === "token") {
      if (access.kind === "account")
        yield* Effect.all(
          [
            checkAccount(prefix, saved),
            checkWebsite(prefix, true),
            checkDomain(domain, prefix, true),
          ],
          { concurrency: 3 },
        );
      yield* approve(`Replace the account token for ${engine} at ${address}.\n${tokenUse}`);
      const token = yield* engineToken(access, engine, domain.domainsZone);
      yield* call({
        doing: "replace the engine's token",
        permission: "Workers Scripts: Edit",
        operation: updateSecret({
          accountId: account,
          scriptName: engine,
          type: "secret_text",
          name: "TOKEN",
          text: token,
        }),
        once: true,
        answer: Schema.Struct({
          name: Schema.Literal("TOKEN"),
          type: Schema.Literal("secret_text"),
        }),
      }).pipe(
        Effect.mapError(
          (error) =>
            new HostError({
              message: `Cloudflare didn't confirm the replacement.${cloudflareDiagnostic(error)} Keep both tokens.`,
              advice:
                "Check the engine's TOKEN secret and test the replacement before revoking either token.",
            }),
        ),
      );
      return {
        text: `The engine for ${address} has the new token. Before you revoke the old one, deploy a site with a new search index to check that this token can create it.`,
        data: { address },
      };
    }

    if (saved && !saved.hasToken && action.kind === "host")
      return yield* new HostError({
        message: "The engine's TOKEN secret is missing.",
        advice: `Run \`npx @pakshi/cli host token --name ${prefix}\` before continuing.`,
      });
    const { website, live, main } = yield* checkWebsite(prefix, !!saved);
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
    const setup =
      action.kind === "host"
        ? yield* Effect.all(
            {
              account: checkAccount(prefix, saved),
              outbound: findWorker(outboundName(prefix)),
              domain: checkDomain(domain, prefix, !!saved),
            },
            { concurrency: 3 },
          )
        : null;
    if (setup?.outbound && !setup.account.directory) return yield* occupied(outboundName(prefix));
    if (!saved) {
      yield* approve(
        [
          `Install Pakshi for ${values.name} at ${address}. ${admin} will be an administrator.`,
          tokenUse,
          `Cloudflare will host the sites, Studio, storage and email under ${sitesDomain}. Charges can apply.`,
          domain.domainsZone
            ? "Use this zone only for Pakshi. All customer domains will go to the edge."
            : "You need a wildcard certificate for this domain. Customer domains are unavailable.",
          "Sites share a domain. Use __Host- cookies in your own code to keep them separate.",
        ].join("\n"),
      );
    }
    if (saved && !admin && access.kind === "browser")
      yield* approve(`Update ${address} and keep the current engine token.`);
    if (admin && saved) {
      const operation = action.kind === "admin" ? "Make" : "Resume installation and make";
      yield* approve(`${operation} ${admin} an administrator of ${address}.`);
      if (live)
        yield* setSecret(
          website,
          { name: "ADMINISTRATOR", value: Redacted.make(`${admin}\n${crypto.randomUUID()}`) },
          ["ADMINISTRATOR"],
        );
    }
    if (action.kind === "host" && setup) {
      const { directory, edge } = setup.account;
      const directoryId = directory ?? (yield* createDirectory(prefix));
      yield* ensureOutbound(prefix, directoryId, setup.outbound);
      if (edge && edge.get("PREVIEWS")?.outbound?.worker.service !== outboundName(prefix))
        return yield* new HostError({
          message: `The current edge must use ${outboundName(prefix)} for outbound preview requests before the engine can update.`,
          advice: `Keep the current edge code. Change only the PREVIEWS outbound Worker to ${outboundName(prefix)}, then run this command again.`,
        });
      const folder = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
      const prepared = yield* Effect.tryPromise({
        try: () =>
          prepareHosted(folder, values, {
            account,
            prefix,
            visitsWorker:
              action.visitsWorker === "none"
                ? null
                : (action.visitsWorker ?? saved?.visitsWorker ?? null),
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
      const secret = saved ? undefined : yield* engineToken(access, engine, domain.domainsZone);
      yield* publish(prepared.engine, account, access.token, secret);
      yield* Console.error("Publishing the edge that answers for sites and Studio.");
      yield* publish(prepared.edge, account, access.token);
      yield* Console.error(`Connecting the addresses and enabling email from mail.${sitesDomain}.`);
      yield* setup.domain.connect;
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
  if (!Schema.is(InstallationName)(name))
    return yield* new HostError({
      message: "Use 1 to 17 lowercase letters or digits for the installation name.",
    });
  const access = yield* hostAccess(action.kind);
  const { token } = access;
  return yield* run(name, action, access).pipe(
    Effect.scoped,
    Effect.provideService(Progress, (step) => Console.error(`${step} ...`)),
    Effect.provide(Cloudflare.layer),
    Effect.provideService(Credentials, { token: Effect.succeed(token) }),
    Effect.provide(FetchHttpClient.layer),
    Effect.mapError((error) => {
      const subject = access.kind === "browser" ? "Cloudflare sign-in" : "account token";
      let reason = error.message;
      if (error._tag === "PermissionMissing")
        reason = `The ${subject} needs "${error.permission}" to ${error.doing}.`;
      if (error._tag === "SignInNeeded") reason = `${error.reason} Check the ${subject}.`;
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
  withoutCustomerDomains = false,
  visitsWorker = null,
}: {
  name: string;
  approvedRuntimeAdditions?: string | null;
  withoutCustomerDomains?: boolean;
  visitsWorker?: string | null;
}) {
  if (visitsWorker !== null && !Schema.is(WorkerName)(visitsWorker))
    return yield* new HostError({
      message: "Give --visits-worker the name of a private Worker, or none.",
    });
  const approvals = list === "none" ? [] : (list?.toLowerCase().split(/\s*,\s*/u) ?? null);
  if (approvals !== null && !Schema.is(Schema.Array(FileHash))(approvals))
    return yield* new HostError({
      message:
        "Give --approved-runtime-additions the full SHA-256 hashes of reviewed added-modules.js files, separated by commas, or none to clear approvals.",
    });
  return yield* command(name, { kind: "host", approvals, withoutCustomerDomains, visitsWorker });
});
export const recover = ({ name, email }: { name: string; email: string }) =>
  command(name, { kind: "admin", email });
export const replaceToken = ({ name }: { name: string }) => command(name, { kind: "token" });
