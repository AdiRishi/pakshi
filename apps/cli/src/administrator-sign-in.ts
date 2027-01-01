import { createServer, type ServerResponse } from "node:http";

import { recoveryCallback } from "@repo/definition/deployment-api";
import { newSecret } from "@repo/definition/values";
import * as Clock from "effect/Clock";
import * as Console from "effect/Console";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { openInBrowser } from "./sign-in.ts";

export class AdministratorSignIn extends Schema.TaggedError<
  AdministratorSignIn,
  { readonly brand: unique symbol }
>("@pakshi/cli/AdministratorSignIn")("AdministratorSignIn", { message: Schema.String }) {}

const escape = (text: string) =>
  text.replaceAll(/[&<>"]/gu, (character) => `&#${character.codePointAt(0)};`);

const page = (title: string, lines: readonly string[], link?: { to: string; label: string }) =>
  `<!doctype html><html lang="en"><meta charset="utf-8"><title>${escape(title)}</title>
<style>body{font:1rem/1.5 system-ui;max-width:40rem;margin:3rem auto;padding:0 1rem;overflow-wrap:anywhere}</style>
<h1>${escape(title)}</h1>${lines.map((line) => `<p>${escape(line)}</p>`).join("")}${
    link ? `<p><a href="${escape(link.to)}">${escape(link.label)}</a></p>` : ""
  }</html>`;

const send = (response: ServerResponse, status: number, html: string) => {
  response.writeHead(status, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
    "Referrer-Policy": "no-referrer",
    Connection: "close",
  });
  response.end(html);
};

/** Waits for the browser, because the command ends right after this. */
const show = (response: ServerResponse, html: string) =>
  Effect.callback<void>((resume) => {
    if (response.destroyed) return resume(Effect.void);
    response.once("close", () => resume(Effect.void));
    send(response, 200, html);
  });

/** `null` for a request that isn't Cloudflare's single answer to this authorization. */
function readReply({ searchParams }: URL, state: string) {
  const states = searchParams.getAll("state");
  const codes = searchParams.getAll("code");
  if (states.length !== 1 || states[0] !== state) return null;
  if (searchParams.has("error")) return { code: null };
  const [code] = codes;
  return code && codes.length === 1 ? { code: Redacted.make(code) } : null;
}

interface Review {
  readonly title: string;
  readonly lines: readonly string[];
}

/**
 * Shows the decision in the administrator's browser, sends them to Cloudflare and waits for its
 * answer on this computer. A private link only appears there, so that no terminal log keeps it.
 */
export const askAdministrator = Effect.fnUntraced(function* <
  A extends { readonly url: string | null },
  E,
  R,
>(
  { authorize, expiresAt }: { readonly authorize: string; readonly expiresAt: number },
  review: Review,
  confirm: (proof: { state: string; code: Redacted.Redacted }) => Effect.Effect<A, E, R>,
) {
  const state = new URL(authorize).searchParams.get("state") ?? "";
  const reviewed = `/review/${newSecret()}`;
  const reply = yield* Deferred.make<{
    code: Redacted.Redacted | null;
    response: ServerResponse;
  }>();
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", recoveryCallback);
    const isHere = request.method === "GET" && request.headers.host === recoveryCallback.host;
    if (isHere && url.pathname === reviewed)
      return send(
        response,
        200,
        page(review.title, review.lines, { to: authorize, label: "Continue to Cloudflare" }),
      );
    const found =
      isHere && url.pathname === recoveryCallback.pathname ? readReply(url, state) : null;
    if (found && Deferred.doneUnsafe(reply, Effect.succeed({ ...found, response }))) return;
    return send(response, 400, page("This isn't a valid reply", ["Nothing changed."]));
  });
  yield* Effect.acquireRelease(
    Effect.callback<void, AdministratorSignIn>((resume) => {
      server.once("error", () =>
        resume(
          new AdministratorSignIn({
            message: `Pakshi can't listen on ${recoveryCallback.host}. Close what uses this port and try again.`,
          }),
        ),
      );
      server.listen(Number(recoveryCallback.port), recoveryCallback.hostname, () =>
        resume(Effect.void),
      );
    }),
    () =>
      Effect.sync(() => {
        server.close();
        server.closeAllConnections();
      }),
  );

  const address = new URL(reviewed, recoveryCallback).href;
  yield* Console.error(
    `Review and confirm this in a browser on this computer. If none opens, visit ${address}`,
  );
  yield* openInBrowser(address);
  const { code, response } = yield* Deferred.await(reply).pipe(
    Effect.timeoutOrElse({
      duration: Math.max(0, expiresAt - (yield* Clock.currentTimeMillis)),
      orElse: () =>
        new AdministratorSignIn({
          message: "Nobody confirmed this with Cloudflare in time. Nothing changed.",
        }),
    }),
  );
  if (!code) {
    yield* show(response, page("Cloudflare wasn't allowed", ["Nothing changed."]));
    return yield* new AdministratorSignIn({
      message: "The Cloudflare authorization was declined. Nothing changed.",
    });
  }
  const outcome = yield* confirm({ state, code }).pipe(
    Effect.tapError(() =>
      show(response, page("This wasn't confirmed", ["The terminal says why."])),
    ),
  );
  yield* show(
    response,
    outcome.url === null
      ? page("Confirmed", ["Go back to the terminal to see what comes next."])
      : page("Give this link to the new owner", [
          "It works once, for one hour. Check who you are talking to and send it privately. You can't open this page again.",
          outcome.url,
        ]),
  );
  return outcome;
}, Effect.scoped);
