import { randomBytes } from "node:crypto";
import { hostname } from "node:os";

import { connectAddress, openCloudSite } from "@repo/cloud-contract";
import { Prompt } from "effect/cli";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Redacted from "effect/Redacted";
import * as Stdio from "effect/Stdio";

import { cloudAddress, loginFile, requestFile } from "../cloud/login-file.ts";
import { openWithLogin, talkingToCloud } from "../cloud/site.ts";
import { type Answer, AsJson } from "../output.ts";

/** Keeps a secret here, and makes the link to the page that lets this computer in. */
const startLogin = Effect.gen(function* () {
  const site = yield* cloudAddress;
  const secret = randomBytes(32).toString("base64url");
  yield* requestFile.write({ site, secret });
  const computer =
    hostname()
      .replaceAll(/[^\p{L}\p{N}._ -]/gu, "")
      .slice(0, 80) || "a computer";
  return connectAddress(site, { secret, computer });
});

const finishLogin = Effect.fnUntraced(function* (code: string) {
  const { site, secret } = yield* requestFile.read;
  const cloud = yield* openCloudSite(site, null);
  const { token, email } = yield* cloud.login.finish({ payload: { secret, code } });
  yield* loginFile.write({ site, token: Redacted.make(token) });
  yield* requestFile.remove;
  return {
    text: `This computer can now deploy the projects of ${email} on Pakshi Cloud. \`npx pakshi logout\` ends that.`,
    data: { email },
  } satisfies Answer;
});

export const login = Effect.fnUntraced(
  function* ({ code }: { readonly code: string | null }) {
    if (code !== null) return yield* finishLogin(code);
    const url = yield* startLogin;
    const stdio = yield* Stdio.Stdio;
    if ((yield* AsJson) || !(yield* stdio.stdinIsTerminal))
      return {
        text: `Open this link in a browser and let this computer in. The page then shows a code. Within ten minutes, run \`npx pakshi login <code>\`.\n${url}`,
        data: { url },
      } satisfies Answer;
    yield* Console.error(`Open this link in a browser and let this computer in:\n${url}`);
    return yield* finishLogin(
      yield* Prompt.run(Prompt.String({ message: "The code that the page shows" })),
    );
  },
  talkingToCloud,
  Effect.provide(FetchHttpClient.layer),
);

export const logout = Effect.gen(function* () {
  const hasEnded = yield* openWithLogin.pipe(
    Effect.flatMap(({ cloud }) => cloud.account.logout()),
    talkingToCloud,
    Effect.as(true),
    // Without a login here or there, nothing is left to end.
    Effect.catch(({ _tag }) => Effect.succeed(_tag === "LoginNeeded")),
  );
  yield* loginFile.remove;
  const text = "This computer has no login for Pakshi Cloud any more.";
  return {
    text: hasEnded
      ? text
      : `${text} But Pakshi Cloud didn't answer. Open "Account" on its website later, and disconnect this computer there too.`,
    data: { hasEnded },
  } satisfies Answer;
}).pipe(Effect.provide(FetchHttpClient.layer));
