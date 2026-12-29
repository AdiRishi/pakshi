import { isPlainLocalhost } from "@repo/definition/wire";
import { Database, Studio } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { Browsers } from "../browser/browser.ts";

/**
 * Opens Studio as an owner without a password, for whoever develops the site. Only a Runtime that
 * simulates everything has a route to it.
 *
 * It also checks the address itself. A page of another site can point its own name at this computer,
 * and then the browser sends that name.
 */
export const signInDeveloper = Effect.gen(function* () {
  const request = yield* HttpServerRequest.toWeb(yield* HttpServerRequest.HttpServerRequest);
  const { origin, hostname } = new URL(request.url);
  const studio = new URL((yield* Studio).linkTo("/"));
  // In tests Studio has a fictional domain and the test client signs in on 127.0.0.1.
  const allowed = isPlainLocalhost(studio) ? origin === studio.origin : hostname === "127.0.0.1";
  if (!allowed) return HttpServerResponse.text("Not found", { status: 404 });
  const { sql } = yield* Database;
  const now = new Date(yield* Clock.currentTimeMillis).toISOString();
  yield* sql`INSERT INTO staff_users
      (id, name, email, emailVerified, createdAt, updatedAt, role, getsEmails, twoFactorEnabled)
    VALUES ('developer', 'Developer', 'developer@example.com', 1, ${now}, ${now}, 'owner', 1, 0)
    ON CONFLICT DO NOTHING`;
  const browser = (yield* Browsers).open(request);
  const { token } = yield* browser.ask((api, headers) =>
    api.openSession({ body: { userId: "developer" }, headers, returnHeaders: true }),
  );
  // Else nobody could try a refund without an authenticator app.
  yield* sql`UPDATE staff_sessions SET forDeveloper = 1 WHERE token = ${token}`;
  const headers = browser.newCookies().map((cookie): [string, string] => ["Set-Cookie", cookie]);
  return HttpServerResponse.raw(
    new Response(null, { status: 303, headers: [["Location", `${origin}/studio/`], ...headers] }),
  );
});
