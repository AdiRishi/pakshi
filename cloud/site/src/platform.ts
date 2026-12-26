import { AsyncLocalStorage } from "node:async_hooks";

import { NotNow, Refused } from "@repo/cloud-contract";
import { addressAt, studioAt } from "@repo/cloud-contract/project-name";
import type { Engine, Outcome } from "@repo/cloud-projects";
import { env } from "cloudflare:workers";
import { refused } from "pakshi";

import { site } from "./site";

/** What somebody hands to the engine, with functions that know this request when it calls them back. */
function forThisRequest<Value>(value: Value): Value | object {
  if (value instanceof Function)
    return AsyncLocalStorage.bind((...args: unknown[]) => Reflect.apply(value, undefined, args));
  if (!(value instanceof Object) || Object.getPrototypeOf(value) !== Object.prototype) return value;
  return Object.fromEntries(
    Object.entries(value).map(([name, part]) => [name, forThisRequest(part)]),
  );
}

/**
 * The engine, a Worker of its own with the only key to the projects. This site knows who may do what,
 * and the engine believes it. A call from there comes in as something new, so without `forThisRequest`
 * nothing here would know for whom it works.
 */
export const openPlatform = (): Engine =>
  new Proxy(env.ENGINE, {
    get:
      (engine, name: keyof Engine) =>
      (...args: readonly unknown[]) =>
        Reflect.apply(engine[name], engine, args.map(forThisRequest)),
  });

/**
 * All projects share the requests that Cloudflare takes, so nobody may use up those of the others.
 * `id` is the project or the organization for which somebody asks. With `NotNow`, a command that is
 * in the middle of something waits and asks again.
 */
export async function limitTo(
  times: number,
  what: string,
  id: string,
  per: "minute" | "hour" = "hour",
  Problem: typeof Refused | typeof NotNow = Refused,
) {
  try {
    await site.rateLimit(what, { times, per, for: id });
  } catch (error) {
    if (!refused(error, "too_many")) throw error;
    const period = per === "hour" ? "an hour" : "a minute";
    throw new Problem({
      reason: `Pakshi Cloud does this ${times} times ${period}, and it was more. Try again in ${period}.`,
    });
  }
}

export function addressesOf(name: string) {
  const domain = sitesDomain();
  return { address: addressAt(name, domain), studio: studioAt(name, domain) };
}

/** Where emails and payments lead: its main domain, or the address that every project has. */
export const mainAddressOf = (name: string, main: { readonly hostname: string } | null) =>
  main ? `https://${main.hostname}` : addressesOf(name).address;

/** What comes after a project's name in the address of its site. */
export const sitesDomain = () => site.secrets.SITES_DOMAIN;

/** What a method of the platform found, for whoever waits for it now. */
export function foundIn<Found>(outcome: Outcome<Found>) {
  if (outcome.status === "refused") throw new Refused({ reason: outcome.reason });
  if (outcome.status === "later")
    throw new NotNow({ reason: `${outcome.reason} Try again in a minute.` });
  const { status: _, ...found } = outcome;
  return found;
}
