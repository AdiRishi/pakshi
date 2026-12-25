import { Account, Cloudflare, Progress } from "@repo/deploy";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import type { HttpClient } from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { type CloudProject, openForProject, talkingToCloud } from "./cloud/site.ts";
import type { KnownError } from "./output.ts";
import { type OwnSite, readProject } from "./project.ts";
import { SignInLayer } from "./sign-in.ts";

const CloudflareLayer = Cloudflare.layer.pipe(
  Layer.provide(SignInLayer),
  Layer.provideMerge(FetchHttpClient.layer),
);

class NotOnCloud extends Schema.TaggedError<NotOnCloud, { readonly brand: unique symbol }>(
  "@pakshi/cli/NotOnCloud",
)("NotOnCloud", {}) {
  override get message() {
    return "Pakshi Cloud can't do this yet. It works for a site in its owner's Cloudflare account. Nothing was changed.";
  }
}

type Work<A, E, R> = (site: OwnSite) => Effect.Effect<A, E, R | Account | Cloudflare | HttpClient>;

const inAccount = <A, E, R>(work: Work<A, E, R>, site: OwnSite) =>
  Effect.provideService(work(site), Account, { id: site.account });

const forCommand = <A, E, R>(work: Effect.Effect<A, E, R>) =>
  work.pipe(
    // Standard output is for the answer alone.
    Effect.provideService(Progress, (step) => Console.error(`${step} ...`)),
    Effect.provide(CloudflareLayer),
  );

/**
 * Runs something for the site in this folder: `own` for one in its owner's Cloudflare account, and
 * `onCloud` for a project on Pakshi Cloud, or `null` if Pakshi Cloud can't do it yet.
 */
export const withSiteOrProject = <A, E, R, A2 = never, E2 extends KnownError = never, R2 = never>(
  own: Work<A, E, R>,
  onCloud: ((project: CloudProject) => Effect.Effect<A2, E2, R2 | HttpClient>) | null,
) =>
  forCommand(
    Effect.gen(function* () {
      const site = yield* readProject;
      if ("account" in site) return yield* inAccount(own, site);
      if (onCloud === null) return yield* new NotOnCloud();
      const project = { name: site.cloud, params: { project: site.cloud } };
      return yield* openForProject.pipe(
        Effect.flatMap((cloud) => onCloud({ ...project, cloud })),
        talkingToCloud,
      );
    }),
  );

class OnlyOnCloud extends Schema.TaggedError<OnlyOnCloud, { readonly brand: unique symbol }>(
  "@pakshi/cli/OnlyOnCloud",
)("OnlyOnCloud", {}) {
  override get message() {
    return "This works only on Pakshi Cloud, and the site in this folder is in its owner's Cloudflare account. Nothing was changed.";
  }
}

/** For a command that only a project on Pakshi Cloud has. */
export const withProject = <A, E extends KnownError, R>(
  onCloud: (project: CloudProject) => Effect.Effect<A, E, R | HttpClient>,
) => withSiteOrProject(() => new OnlyOnCloud(), onCloud);

/** For a command that Pakshi Cloud can't do yet. */
export const withSite = <A, E, R>(own: Work<A, E, R>) => withSiteOrProject(own, null);
