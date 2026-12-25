import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  connectDomain,
  disconnectDomain,
  findNameServers,
  listDomains,
} from "./cloudflare/domains.ts";
import { Progress } from "./progress.ts";
import { AskHostname } from "./site/ask-hostname.ts";
import { copyVersion } from "./site/copy-version.ts";
import { keepAsking, NotYet } from "./site/keep-asking.ts";
import { writeLabel } from "./site/label.ts";
import { type LiveSite, lookAtLiveSite } from "./site/look.ts";
import { replaceLive } from "./site/replace-live.ts";
import { openRuntime } from "./site/runtime-client.ts";
import { addressBinding, readText } from "./site/runtime-version.ts";
import { readRelease, releasePath } from "./site/switch.ts";

export const Hostname = Schema.String.check(
  Schema.isPattern(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/u, {
    message: "Use a domain such as example.com or www.example.com, in lowercase",
  }),
);

export class DomainNotFound extends Schema.TaggedError<
  DomainNotFound,
  { readonly brand: unique symbol }
>("@repo/deploy/DomainNotFound")("DomainNotFound", {
  site: Schema.String,
  hostname: Schema.String,
}) {
  override get message() {
    return `${this.hostname} isn't connected to ${this.site}. See what is with \`pakshi domain list\`.`;
  }
}

const addressOf = (hostname: string) => `https://${hostname}`;

/** Fails until visitors of a hostname get this site. It needs a DNS record and a certificate first. */
const askAt = Effect.fnUntraced(function* (hostname: string, servers: readonly string[]) {
  const ask = yield* AskHostname;
  const answer = yield* ask(hostname, releasePath, servers);
  if (!answer) return yield* new NotYet({ last: "nothing" });
  yield* readRelease(answer);
  return true;
});

/**
 * Tells the Runtime which address goes into emails, and where a payment comes back to. The Runtime
 * tells the payment providers.
 */
const setMainAddress = Effect.fnUntraced(function* (
  { runtime, database }: LiveSite,
  address: string,
) {
  if (readText(runtime.live, addressBinding) === address) return;
  const version = yield* copyVersion(runtime.name, runtime.live, {
    secretsOf: runtime.live,
    change: new Map([
      [addressBinding, { type: "plain_text", name: addressBinding, text: address }],
    ]),
    tag: writeLabel(runtime.label),
  });
  yield* replaceLive(runtime, version);
  yield* (yield* openRuntime(runtime, database))(version).activateAgain;
});

const mainOf = ({ site, runtime }: LiveSite) => readText(runtime.live, addressBinding) ?? site.url;

export const readDomains = Effect.fn("readDomains")(function* (name: string) {
  const state = yield* lookAtLiveSite(name);
  const main = mainOf(state);
  const domains = yield* Effect.forEach(
    yield* listDomains(name),
    Effect.fnUntraced(function* (domain) {
      const servers = yield* findNameServers(domain.zone_name);
      const ready = yield* askAt(domain.hostname, servers).pipe(
        Effect.catchTag("NotYet", () => Effect.succeed(false)),
      );
      return {
        hostname: domain.hostname,
        main: addressOf(domain.hostname) === main,
        ready,
      };
    }),
    { concurrency: 4 },
  );
  return { address: state.site.url, main, domains };
});

/**
 * Connects a hostname. The first one becomes the main one, and a later one if it is asked for, but
 * only once visitors reach the site there. `ready` is false if that takes longer than 90 seconds,
 * and then the same command goes on with it.
 */
export const addDomain = Effect.fn("addDomain")(function* (
  name: string,
  hostname: string,
  { main }: { readonly main: boolean },
) {
  const state = yield* lookAtLiveSite(name);
  const report = yield* Progress;
  const connected = yield* listDomains(name);
  const domain =
    connected.find((known) => known.hostname === hostname) ??
    (yield* connectDomain(hostname, name));
  yield* report(`Waiting for ${hostname} to show the site`);
  const servers = yield* findNameServers(domain.zone_name);
  const ready = yield* keepAsking(hostname, askAt(hostname, servers)).pipe(
    Effect.catchTag("NoAnswer", () => Effect.succeed(false)),
  );
  const becomesMain = main || mainOf(state) === state.site.url;
  if (ready && becomesMain) yield* setMainAddress(state, addressOf(hostname));
  return { hostname, ready, main: ready && becomesMain ? addressOf(hostname) : mainOf(state) };
});

export const removeDomain = Effect.fn("removeDomain")(function* (name: string, hostname: string) {
  const state = yield* lookAtLiveSite(name);
  const connected = yield* listDomains(name);
  const domain = connected.find((known) => known.hostname === hostname);
  if (!domain) return yield* new DomainNotFound({ site: name, hostname });
  const next = connected.find((known) => known !== domain);
  let main = mainOf(state);
  if (main === addressOf(hostname)) {
    // First, so that no email gets a link that leads nowhere.
    main = next ? addressOf(next.hostname) : state.site.url;
    yield* setMainAddress(state, main);
  }
  yield* disconnectDomain(domain);
  return { hostname, main };
});
