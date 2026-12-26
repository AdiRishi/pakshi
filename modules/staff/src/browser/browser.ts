import { askAuth, type AuthRefused } from "@repo/better-auth";
import type { TextLanguage } from "@repo/module/runtime";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { openAuth, staffCookies, type Auth, type AuthOptions } from "../sign-in/better-auth.ts";
import { readMadeKeys } from "../sign-in/made-keys.ts";

interface AuthAnswer<Response> {
  readonly response: Response;
  readonly headers?: Headers | null | undefined;
}

/** The browser that asks for something, with its cookies and those that it gets back. */
export class Browser extends Context.Service<
  Browser,
  {
    /** The Runtime's own address, as this browser opened it. */
    readonly origin: string;
    /** `null` where Cloudflare isn't in front, as in local development. */
    readonly address: string | null;
    /** The one that Studio is shown in. */
    readonly language: TextLanguage;
    /**
     * Of the passwords in this request, in the order in which they were wanted. Empty if nobody has
     * asked for them yet, and `null` if nobody can.
     */
    readonly madeKeys: AuthOptions["madeKeys"] | null;
    /** The ID of the role that an owner looks at Studio with, or `null`. Anybody can send one. */
    readonly asRole: string | null;
    /** Asks Better Auth for this browser, and passes on the cookies that it answers with. */
    readonly ask: <Response>(
      question: (api: Auth["api"], headers: Headers) => Promise<AuthAnswer<Response>>,
    ) => Effect.Effect<Response, AuthRefused>;
    readonly readCookie: (name: string) => string | null;
    readonly setCookie: (name: string, value: string, maxAgeSeconds: number) => void;
    /** As `Set-Cookie` headers, in the order in which they must arrive. */
    readonly newCookies: () => readonly string[];
  }
>()("@repo/staff/Browser") {}

/** A header takes only Latin letters, so Studio writes the ID as in an address. */
function readRole(sent: string | null) {
  try {
    return sent && decodeURIComponent(sent);
  } catch {
    return sent;
  }
}

type Options = Omit<AuthOptions, "origin" | "madeKeys">;

const open = (request: Request, options: Options): Browser["Service"] => {
  const { origin } = new URL(request.url);
  const madeKeys = readMadeKeys(request);
  // Opened with the first question, and then somebody waits for it. If a request ended before Better
  // Auth had loaded its parts, every later request would wait for them for ever.
  let auth: Auth | undefined;
  const cookies = request.headers.get("Cookie") ?? "";
  const newCookies: string[] = [];
  const { cookiePrefix, defaultCookieAttributes } = staffCookies(origin);
  const fullName = (name: string) => `${cookiePrefix}.${name}`;
  return {
    origin,
    madeKeys,
    address: request.headers.get("CF-Connecting-IP"),
    language: request.headers.get("Pakshi-Language") === "fr" ? "fr" : "en",
    asRole: readRole(request.headers.get("Pakshi-Role")),
    ask: Effect.fnUntraced(function* (question) {
      const { response, headers } = yield* askAuth(() => {
        auth ??= openAuth({ ...options, origin, madeKeys: madeKeys ?? [] });
        return question(auth.api, new Headers({ Cookie: cookies }));
      });
      newCookies.push(...(headers?.getSetCookie() ?? []));
      return response;
    }),
    readCookie: (name) => {
      const start = `${fullName(name)}=`;
      const found = cookies.split(/;\s*/u).find((cookie) => cookie.startsWith(start));
      return found === undefined ? null : found.slice(start.length);
    },
    setCookie: (name, value, maxAgeSeconds) => {
      const { path, secure } = defaultCookieAttributes;
      newCookies.push(
        `${fullName(name)}=${value}; Max-Age=${maxAgeSeconds}; Path=${path}; HttpOnly; SameSite=Strict${secure ? "; Secure" : ""}`,
      );
    },
    newCookies: () => newCookies,
  };
};

export class Browsers extends Context.Service<
  Browsers,
  { readonly open: (request: Request) => Browser["Service"] }
>()("@repo/staff/Browsers") {
  static readonly layer = (options: Options) =>
    Layer.succeed(Browsers, { open: (request) => open(request, options) });
}
