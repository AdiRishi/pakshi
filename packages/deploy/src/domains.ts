import { whichReleasePath } from "@repo/definition/hosting";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  connectDomain,
  disconnectDomain,
  type Domain,
  findNameServers,
  listDomains,
} from "./cloudflare/domains.ts";
import { checkWidgetDomains, ensureWidget, widgetBindings } from "./cloudflare/turnstile.ts";
import type { NewBinding } from "./cloudflare/workers.ts";
import { report } from "./progress.ts";
import { AskHostname } from "./site/asking/ask-hostname.ts";
import { keepAsking, NotYet } from "./site/asking/keep-asking.ts";
import { openRuntime } from "./site/asking/runtime-client.ts";
import { readRelease } from "./site/asking/test-release.ts";
import { type LiveSite, lookAtLiveSite } from "./site/finding/look.ts";
import { addressBinding } from "./site/versions/bindings.ts";
import { copyVersion } from "./site/versions/copy-version.ts";
import { writeLabel } from "./site/versions/label.ts";
import { replaceLive } from "./site/versions/replace-live.ts";
import { readText } from "./site/versions/runtime-version.ts";

export class DomainNotFound extends Schema.TaggedError<
  DomainNotFound,
  { readonly brand: unique symbol }
>("@repo/deploy/DomainNotFound")("DomainNotFound", {
  site: Schema.String,
  hostname: Schema.String,
}) {
  override get message() {
    return `${this.hostname} isn't connected to ${this.site}. See what is with \`npx pakshi domain list\`.`;
  }
}

const addressOf = (hostname: string) => `https://${hostname}`;

/** Fails until visitors of a hostname get this site. It needs a DNS record and a certificate first. */
const askAt = Effect.fnUntraced(function* (hostname: string, servers: readonly string[]) {
  const ask = yield* AskHostname;
  const answer = yield* ask(hostname, whichReleasePath, servers);
  if (!answer) return yield* new NotYet({ last: "nothing" });
  yield* readRelease(answer);
  return true;
});

/**
 * Tells the Runtime which address goes into emails, and where a payment comes back to. The Runtime
 * tells the payment providers.
 */
const setMainAddress = Effect.fnUntraced(function* (
  { runtime, bucket, names }: LiveSite,
  address: string,
  hosts: readonly string[],
) {
  const sitekey = readText(runtime.live, "PAKSHI_WIDGET");
  const change = new Map<string, NewBinding>();
  if (readText(runtime.live, addressBinding) !== address)
    change.set(addressBinding, { type: "plain_text", name: addressBinding, text: address });
  if (sitekey) {
    const widget = yield* ensureWidget({
      name: names.mark,
      bucket: names.bucket,
      sitekey,
      domains: hosts,
    });
    if (
      widget.sitekey !== sitekey ||
      widget.modifiedOn !== readText(runtime.live, "PAKSHI_WIDGET_VERSION") ||
      widget.domains.toSorted().join(",") !== readText(runtime.live, "PAKSHI_WIDGET_HOSTS")
    )
      for (const binding of widgetBindings(widget)) change.set(binding.name, binding);
  }
  if (!change.size) return;
  const version = yield* copyVersion(runtime.name, runtime.live, {
    secretsOf: runtime.live,
    change,
    tag: writeLabel(runtime.label),
  });
  yield* replaceLive(runtime, version);
  const live = yield* openRuntime(runtime, bucket);
  yield* live.runs(version);
  yield* live.activateAgain;
});

const mainOf = ({ site, runtime }: LiveSite) => readText(runtime.live, addressBinding) ?? site.url;

const isReady = Effect.fnUntraced(function* ({ hostname, zone_name }: Domain) {
  const servers = yield* findNameServers(zone_name);
  return yield* askAt(hostname, servers).pipe(
    Effect.catchTag("NotYet", () => Effect.succeed(false)),
  );
});

export const readDomains = Effect.fn("readDomains")(function* (name: string) {
  const state = yield* lookAtLiveSite(name);
  const main = mainOf(state);
  const domains = yield* Effect.forEach(
    yield* listDomains(name),
    Effect.fnUntraced(function* (domain) {
      return {
        hostname: domain.hostname,
        main: addressOf(domain.hostname) === main,
        ready: yield* isReady(domain),
      };
    }),
    { concurrency: 4 },
  );
  return { address: state.site.url, main, domains };
});

/**
 * Connects a hostname. The first one becomes the main one, and a later one if it is asked for, but
 * only once visitors reach the site there. `ready` is false if that takes longer than 90 seconds,
 * and then the same command goes on with it. `passkeys` says how many people have one for the main
 * address of before, if there is another one now.
 */
export const addDomain = Effect.fn("addDomain")(function* (
  name: string,
  hostname: string,
  { main }: { readonly main: boolean },
) {
  const state = yield* lookAtLiveSite(name);
  const hosts = readText(state.runtime.live, "PAKSHI_WIDGET_HOSTS")?.split(",") ?? [];
  const add = hosts.length > 0 && !hosts.includes(hostname);
  if (add) {
    hosts.push(hostname);
    yield* checkWidgetDomains(hosts);
  }
  const domain = yield* connectDomain(hostname, name);
  yield* report(`Waiting for ${hostname} to show the site`);
  const servers = yield* findNameServers(domain.zone_name);
  const ready = yield* keepAsking(hostname, askAt(hostname, servers)).pipe(
    Effect.catchTag("NoAnswer", () => Effect.succeed(false)),
  );
  const becomesMain = main || mainOf(state) === state.site.url;
  const before = mainOf(state);
  const next = ready && becomesMain ? addressOf(hostname) : before;
  if (next === before) {
    if (ready && add) yield* setMainAddress(state, next, hosts);
    return { hostname, ready, main: before, passkeys: null };
  }
  const live = yield* openRuntime(state.runtime, state.bucket);
  const people = yield* live.countPasskeys;
  yield* setMainAddress(state, next, hosts);
  return { hostname, ready, main: next, passkeys: people ? { people, address: before } : null };
});

export const removeDomain = Effect.fn("removeDomain")(function* (name: string, hostname: string) {
  const state = yield* lookAtLiveSite(name);
  const connected = yield* listDomains(name);
  const domain = connected.find((known) => known.hostname === hostname);
  if (!domain) return yield* new DomainNotFound({ site: name, hostname });
  let main = mainOf(state);
  if (main === addressOf(hostname)) {
    // First, so that no email gets a link that leads nowhere.
    main = state.site.url;
    for (const other of connected) {
      if (other !== domain && (yield* isReady(other))) {
        main = addressOf(other.hostname);
        break;
      }
    }
  }
  const hosts = (readText(state.runtime.live, "PAKSHI_WIDGET_HOSTS") ?? "")
    .split(",")
    .filter((host) => host !== hostname);
  yield* setMainAddress(state, main, hosts);
  yield* disconnectDomain(domain);
  return { hostname, main };
});
