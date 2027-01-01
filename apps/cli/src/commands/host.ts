import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { updateSecret } from "@distilled.cloud/cloudflare/workers";
import {
  burstLimits,
  installedTraffic,
  runtimeLimits,
  siteLimits,
  type TrafficProfile,
  trafficProfiles,
} from "@repo/cloud-contract/traffic";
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
import * as Equal from "effect/Equal";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { engineToken, hostAccess, type HostAccess } from "../host/access.ts";
import {
  checkAccount,
  checkWebsite,
  installed,
  occupied,
  settings,
  zonesOfToken,
} from "../host/account.ts";
import { cloudflareDiagnostic } from "../host/diagnostics.ts";
import { checkDomain, hostingDomain } from "../host/domain.ts";
import { ensureOutbound } from "../host/outbound.ts";
import {
  administrator,
  askDomains,
  askInstallationSettings,
  confirm,
  HostError,
  questions,
} from "../host/questions.ts";
import { InstallationName, outboundName, type InstallationSettings } from "../hosted-workers.ts";
import { prepareHosted } from "../hosted.ts";
import { installStorage, installHost } from "../infra/host.ts";
import type { Answer } from "../output.ts";
import { readRuntime } from "../runtime.ts";

const setEngineToken = Effect.fnUntraced(function* (
  account: string,
  engine: string,
  access: HostAccess,
  domainsZone: string | null,
) {
  const token = yield* engineToken(access, engine, domainsZone);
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
});

const sameInstallation = Effect.fnUntraced(
  function* (
    saved: NonNullable<Effect.Success<ReturnType<typeof installed>>>,
    domain: Effect.Success<ReturnType<typeof hostingDomain>>,
    address: string,
  ) {
    const { prefix, sitesDomain, domainsZone } = saved;
    const { zones } = yield* zonesOfToken(false, (yield* Account).id);
    const { zone } = yield* hostingDomain(zones, sitesDomain, domainsZone === null);
    const current = yield* installed(prefix);
    const { live, main } = yield* checkWebsite(prefix, true);
    return (
      current !== null &&
      current.directory === saved.directory &&
      current.sitesDomain === sitesDomain &&
      current.domainsZone === domainsZone &&
      Equal.equals(current.installationSettings.domains, saved.installationSettings.domains) &&
      zone.id === domain.zone.id &&
      zone.name === domain.zone.name &&
      live &&
      main === address
    );
  },
  Effect.catchTag(["HostError", "NameTaken"], () => Effect.succeed(false)),
);

const giveLink = Effect.fnUntraced(function* (
  website: string,
  address: string,
  email: string,
  kind: "host" | "admin",
) {
  const fetch = yield* FetchHttpClient.Fetch;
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
  const link = URL.parse(url);
  if (kind === "admin" && (link?.protocol !== "https:" || link.origin !== address))
    return yield* new HostError({
      message: "The sign-in link doesn't match the confirmed console.",
    });
  const until = new Date(expiresAt).toJSON();
  if (!until) return yield* new HostError({ message: "The sign-in link has an invalid expiry." });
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
  return {
    text: `Open this private file to sign in as ${email}. The link works once, until ${until}. Delete the file afterwards.\n${file}`,
    data: { file, expiresAt: until },
  };
});

type Action =
  | {
      kind: "host";
      traffic: string | null;
      approvals: readonly string[] | null;
      publicRegistration: boolean;
      turnstile: boolean;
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
    const publicRegistration = action.kind === "host" && action.publicRegistration;
    if (saved && publicRegistration && saved.installationSettings.domains !== "anyone")
      return yield* new HostError({
        message:
          "This installation is private. Only a new installation can enable public registration.",
        advice: "Omit --public-registration to keep the current sign-in domains.",
      });
    const answers = saved ?? (yield* askInstallationSettings(ask, publicRegistration));
    const { sitesDomain } = answers;
    let installationSettings: InstallationSettings = answers.installationSettings;
    if (action.kind === "host" && (!saved || action.turnstile))
      installationSettings = { ...installationSettings, turnstile: true };
    if (
      action.kind === "host" &&
      saved &&
      installationSettings.domains !== "anyone" &&
      !installationSettings.domains.every(isEmailDomain)
    ) {
      yield* Console.error("The saved sign-in domains include an invalid email domain.");
      installationSettings = { ...installationSettings, domains: yield* askDomains(ask) };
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
    if (action.kind === "host" && installationSettings.turnstile)
      yield* Console.error(
        `Turnstile will protect email requests and resends on ${address}. Sign-in requires JavaScript.`,
      );
    const registration =
      installationSettings.domains === "anyone"
        ? "Public registration. Anyone can sign in, create organizations and host sites on this account."
        : `Private registration. People at ${installationSettings.domains.join(", ")} and invited people can sign in. Only administrators can create organizations.`;
    const approve = (what: string) => confirm(ask, prefix, [target, registration, what].join("\n"));
    const tokenUse =
      access.kind === "browser"
        ? [
            "Create an account token for the engine to edit Workers Scripts, R2, Turnstile, AI Search and Artifacts and read Workers Observability.",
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
      yield* setEngineToken(account, engine, access, domain.domainsZone);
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
    let traffic: TrafficProfile = saved?.traffic ?? "observe";
    if (action.kind === "host") {
      const chosen =
        action.traffic ??
        (saved
          ? traffic
          : yield* ask(
              "Choose traffic limits. Type observe to measure bursts or pilot to refuse them and reduce site CPU.",
            ));
      if (!Schema.is(Schema.Literals(trafficProfiles))(chosen))
        return yield* new HostError({ message: "Choose observe or pilot for --traffic." });
      traffic = chosen;
      const limits = siteLimits[traffic];
      yield* Console.error(
        [
          traffic === "pilot" ? "Pilot. Refuse bursts." : "Observe bursts.",
          `Allow about ${burstLimits.LIVE_BURST} requests per minute per location and ${burstLimits.PREVIEW_BURST} across a site's previews. Studio and critical routes have separate pools.`,
          `Per call, the site gets ${limits.cpuMs} ms CPU and ${limits.subRequests} subrequests. Runtime gets ${runtimeLimits.cpuMs} ms CPU and ${runtimeLimits.subRequests} subrequests.`,
          "Site overrides stay in effect. These limits cannot cap your bill.",
        ].join(" "),
      );
    }
    if (!saved) {
      yield* approve(
        [
          `Install the ${installationSettings.name} console at ${address}. ${admin} will be an administrator.`,
          tokenUse,
          `Cloudflare will host the sites, Studio, storage and email under ${sitesDomain}. Pakshi will store installation state in a dedicated Worker with a Durable Object and two secrets. Charges can apply.`,
          domain.domainsZone
            ? "Use this zone only for Pakshi. All customer domains will go to the edge."
            : "You need a wildcard certificate for this domain. Customer domains are unavailable.",
          "Sites share a domain. Use __Host- cookies in your own code to keep them separate.",
        ].join("\n"),
      );
    }
    if (saved && !admin && access.kind === "browser")
      yield* approve(`Update ${address} and keep the current engine token.`);
    const warning =
      action.kind === "admin" ? "Administrator access may already have changed. " : "";
    if (admin && saved) {
      const operation = action.kind === "admin" ? "Make" : "Resume installation and make";
      yield* approve(`${operation} ${admin} an administrator of ${address}.`);
      if (action.kind === "admin" && !(yield* sameInstallation(saved, domain, address)))
        return yield* new HostError({
          message: "Couldn't verify the same installation. No administrator was added.",
          advice: "Rerun the command to review the installation and confirm again.",
        });
      if (live)
        yield* setSecret(
          website,
          { name: "ADMINISTRATOR", value: Redacted.make(`${admin}\n${crypto.randomUUID()}`) },
          ["ADMINISTRATOR"],
        ).pipe(
          Effect.mapError((error) =>
            action.kind === "admin" && error._tag === "CloudflareError"
              ? new HostError({
                  message: `Cloudflare didn't confirm the administrator change.${cloudflareDiagnostic(error)}`,
                  advice: `${warning}Check the console before running the command again.`,
                })
              : error,
          ),
        );
    }
    if (action.kind === "host" && setup) {
      const { edge } = setup.account;
      const directoryId = yield* installStorage(account, prefix, setup.account);
      yield* ensureOutbound(prefix, directoryId, setup.outbound);
      if (edge && edge.get("PREVIEWS")?.outbound?.worker.service !== outboundName(prefix))
        return yield* new HostError({
          message: `The current edge must use ${outboundName(prefix)} for outbound preview requests before the engine can update.`,
          advice: `Keep the current edge code. Change only the PREVIEWS outbound Worker to ${outboundName(prefix)}, then run this command again.`,
        });
      const folder = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
      const prepared = yield* Effect.tryPromise({
        try: () =>
          prepareHosted(folder, installationSettings, {
            account,
            prefix,
            traffic,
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
      const host = { account, kind: "host", name: prefix } as const;
      const worker = { ...host, input: prepared.input, updating: !!saved };
      yield* installHost({ ...worker, stack: "engine" });
      if (!saved) yield* setEngineToken(account, engine, access, domain.domainsZone);
      yield* Console.error("Publishing the edge that answers for sites and Studio.");
      yield* installHost({ ...worker, stack: "edge" });
      const published = yield* settings(prepared.input.installation.edge);
      if (!published || installedTraffic(published, directoryId) !== traffic)
        return yield* new HostError({
          message: "Cloudflare did not confirm the Edge traffic limits. The update is incomplete.",
          advice:
            "Check the Edge rate limiting bindings and run the host command again before opening the installation.",
        });
      yield* Console.error(`Connecting the addresses and enabling email from mail.${sitesDomain}.`);
      yield* installHost({ ...host, stack: "network", ...setup.domain });
      yield* Console.error(`Publishing the ${installationSettings.name} console.`);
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
      ? yield* giveLink(website, address, admin, action.kind).pipe(
          Effect.mapError(
            (error) =>
              new HostError({
                message:
                  action.kind === "admin" && !(error instanceof HostError)
                    ? "Couldn't get a sign-in link for the console."
                    : error.message,
                advice: `${warning}To get a sign-in link, run \`npx @pakshi/cli host admin ${admin} --name ${prefix}\`.`,
              }),
          ),
        )
      : null;
    return {
      text: [
        `The ${installationSettings.name} console is online at ${address}.`,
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
  publicRegistration = false,
  turnstile = false,
  withoutCustomerDomains = false,
  traffic = null,
  visitsWorker = null,
}: {
  name: string;
  approvedRuntimeAdditions?: string | null;
  publicRegistration?: boolean;
  turnstile?: boolean;
  withoutCustomerDomains?: boolean;
  traffic?: string | null;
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
  return yield* command(name, {
    kind: "host",
    approvals,
    traffic,
    publicRegistration,
    turnstile,
    withoutCustomerDomains,
    visitsWorker,
  });
});
export const recover = ({ name, email }: { name: string; email: string }) =>
  command(name, { kind: "admin", email });
export const replaceToken = ({ name }: { name: string }) => command(name, { kind: "token" });
