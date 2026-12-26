import { visitorCookieName } from "@repo/definition/wire";

import { now } from "../time.ts";

/** What a line of `Set-Cookie` says about the end of its cookie, in milliseconds since 1970. */
function endOf(attributes: string) {
  const seconds = /(?:^|;)\s*max-age=(-?\d+)/iu.exec(attributes)?.[1];
  if (seconds !== undefined) return now().getTime() + Number(seconds) * 1000;
  const date = /(?:^|;)\s*expires=([^;]+)/iu.exec(attributes)?.[1];
  return date === undefined ? Infinity : Date.parse(date);
}

/** The cookies of one visitor, as a browser keeps them from one request to the next. */
export function browserAt(address: string, headers: HeadersInit, session: string | undefined) {
  const origin = new URL(address);
  const { cookie = "", ...others } = Object.fromEntries(new Headers(headers));
  const kept = new Map<string, { readonly value: string; readonly ends: number }>();
  const keep = (cookie: string, ends = Infinity) => {
    const [name = "", ...value] = cookie.trim().split("=");
    if (name) kept.set(name, { value: value.join("="), ends });
  };
  for (const one of cookie.split(";")) keep(one);
  keep(`${visitorCookieName("guest", origin)}=${crypto.randomUUID()}`);
  if (session !== undefined) keep(`${visitorCookieName("session", origin)}=${session}`);
  return {
    /** Remembers what an answer leaves in the browser, or takes away. */
    take({ headers }: Response) {
      for (const line of headers.getSetCookie()) {
        const [cookie = "", ...attributes] = line.split(";");
        keep(cookie, endOf(attributes.join(";")));
      }
    },
    request(path: string, init?: RequestInit) {
      // A browser follows a redirect itself. Headers of this one request come first.
      const made = new Request(new URL(path, origin), { redirect: "manual", ...init });
      for (const [name, value] of Object.entries(others))
        if (!made.headers.has(name)) made.headers.set(name, value);
      const more = made.headers.get("Cookie");
      const cookies = more === null ? [] : [more];
      for (const [name, { value, ends }] of kept)
        if (ends > now().getTime()) cookies.push(`${name}=${value}`);
      made.headers.set("Cookie", cookies.join("; "));
      return made;
    },
  };
}
