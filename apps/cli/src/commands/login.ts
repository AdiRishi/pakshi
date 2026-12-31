import { randomBytes } from "node:crypto";
import { hostname } from "node:os";

import { connectAddress, openCloudSite, Refused } from "@repo/cloud-contract";
import { refuseProjectName } from "@repo/cloud-contract/project-name";
import { Prompt } from "effect/cli";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Stdio from "effect/Stdio";

import { consoleAddress, loginFile, requestFile } from "../cloud/login-file.ts";
import { deployKey, openWithLogin, separateHome, talkingToCloud } from "../cloud/site.ts";
import { type Answer, AsJson } from "../output.ts";
import { configuredConsole, linkProject } from "../project.ts";

export const link = Effect.fnUntraced(function* ({ project }: { readonly project: string }) {
  const target = yield* linkProject(project);
  return {
    text: `This folder is for ${target.cloud} on ${target.origin}.`,
    data: target,
  } satisfies Answer;
}, Effect.provide(FetchHttpClient.layer));

function projectAt(link: string) {
  const url = URL.parse(link);
  if (url?.protocol !== "https:" || link !== url.origin + url.pathname) return null;
  const project = /^\/sites\/([^/]+)\/?$/u.exec(url.pathname)?.[1];
  if (!project || project === "new" || refuseProjectName(project)) return null;
  return { site: url.origin, project };
}

type LoginRequest = Effect.Success<typeof requestFile.read>;

const noRequest = new Refused({
  reason: "No matching login request. Start again with the original login command.",
});

const checkWorkspace = Effect.fnUntraced(function* (
  project: string | undefined,
  selected?: string,
) {
  const saved = yield* loginFile.optional;
  if (saved?.grant) return yield* separateHome;
  if (project !== undefined && (saved || Option.isSome(yield* deployKey)))
    return yield* separateHome;
  const site = yield* consoleAddress(yield* configuredConsole(project), { site: selected });
  if (saved && saved.site !== site)
    return yield* new Refused({
      reason: `You are signed in to ${saved.site}. Run \`npx pakshi logout\` before signing in to ${site}.`,
    });
  return site;
});

const finishLogin = Effect.fnUntraced(function* ({ site, ...request }: LoginRequest, code: string) {
  yield* checkWorkspace(request.project, site);
  const cloud = yield* openCloudSite(site, null);
  const { token, email, grant } = yield* cloud.login.finish({ payload: { ...request, code } });
  if (grant?.project !== request.project)
    return yield* new Refused({
      reason:
        "The approved access doesn't match this login request. Start again with the original login command.",
    });
  yield* loginFile.write({ site, token: Redacted.make(token), ...(grant && { grant }) });
  yield* requestFile.remove;
  const access = grant
    ? [
        `${email} approved ${grant.access === "production" ? "builds and production deployments" : "builds and previews"} for ${grant.project} only.`,
        `Use {"origin":"${site}","cloud":"${grant.project}"} in pakshi.json.`,
        ...(grant.access === "preview"
          ? ["Run `npx pakshi preview` to build and test the site before launch."]
          : []),
      ].join(" ")
    : `This computer now has the permissions of ${email} on ${site}. Open ${site}/sites to create a site or accept an invitation. To choose a project, run \`npx pakshi link <project>\` in the site folder.`;
  return {
    text: `${access} Run \`npx pakshi logout\` to disconnect.`,
    data: { email, grant, origin: site },
  } satisfies Answer;
});

export const login = Effect.fnUntraced(
  function* ({ code, project }: { readonly code: string | null; readonly project: string | null }) {
    const target = project === null ? null : projectAt(project);
    if (project !== null && !target)
      return yield* new Refused({
        reason:
          "Use the project link from Pakshi Cloud, such as https://cloud.example/sites/tea-shop.",
      });
    if (code !== null) {
      const pending = yield* requestFile.optional;
      if (
        !pending ||
        (target && (pending.site !== target.site || pending.project !== target.project))
      )
        return yield* noRequest;
      return yield* finishLogin(pending, code);
    }
    if (!target && (yield* requestFile.optional)?.project) return yield* separateHome;
    const site = yield* checkWorkspace(target?.project, target?.site);
    const request: LoginRequest = {
      site,
      ...(target && { project: target.project }),
      secret: randomBytes(32).toString("base64url"),
    };
    yield* requestFile.write(request);
    const url = connectAddress(request.site, { ...request, hostname: hostname() });
    const instruction = target
      ? `Open this link to choose access to ${target.project} only. Use a separate home directory with no other login or deploy key.`
      : "Open this link to let this computer use your Pakshi Cloud account.";
    const stdio = yield* Stdio.Stdio;
    if ((yield* AsJson) || !(yield* stdio.stdinIsTerminal))
      return {
        text: `${instruction} Within ten minutes, run \`npx pakshi login <code>\` with the code on the page.\n${url}`,
        data: { url },
      } satisfies Answer;
    yield* Console.error(`${instruction}\n${url}`);
    const answer = yield* Prompt.run(Prompt.String({ message: "The code that the page shows" }));
    if ((yield* requestFile.optional)?.secret !== request.secret) return yield* noRequest;
    return yield* finishLogin(request, answer);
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
  yield* requestFile.remove;
  const text = "This computer has no login for Pakshi Cloud any more.";
  return {
    text: hasEnded
      ? text
      : `${text} But Pakshi Cloud didn't answer. Open "Account" on its website later, and disconnect this computer there too.`,
    data: { hasEnded },
  } satisfies Answer;
}).pipe(Effect.provide(FetchHttpClient.layer));
