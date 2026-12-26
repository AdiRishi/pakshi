import { Account, Cloudflare, Progress } from "@repo/deploy";
import type { KnownError } from "@repo/deploy";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import type { HttpClient } from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { type CloudProject, onProject } from "./cloud/site.ts";
import { type OwnSite, readProject } from "./project.ts";
import { SignInLayer } from "./sign-in.ts";

const CloudflareLayer = Cloudflare.layer.pipe(
  Layer.provide(SignInLayer),
  Layer.provideMerge(FetchHttpClient.layer),
);

type Work<A, E, R> = (site: OwnSite) => Effect.Effect<A, E, R | Account | Cloudflare | HttpClient>;

const inAccount = <A, E, R>(work: Work<A, E, R>, site: OwnSite) =>
  Effect.provideService(work(site), Account, { id: site.account });

export const forCommand = <A, E, R>(work: Effect.Effect<A, E, R>) =>
  work.pipe(
    // Standard output is for the answer alone.
    Effect.provideService(Progress, (step) => Console.error(`${step} ...`)),
    Effect.provide(CloudflareLayer),
  );

/**
 * Runs something for the site in this folder: `own` for one in its owner's Cloudflare account, and
 * `onCloud` for a project on Pakshi Cloud.
 */
export const withSiteOrProject = <A, E, R, A2, E2 extends KnownError, R2>(
  own: Work<A, E, R>,
  onCloud: (project: CloudProject) => Effect.Effect<A2, E2, R2 | HttpClient>,
) =>
  forCommand(
    Effect.gen(function* () {
      const site = yield* readProject;
      if ("account" in site) return yield* inAccount(own, site);
      return yield* onProject(site.cloud, onCloud);
    }),
  );

class NotOnCloud extends Schema.TaggedError<NotOnCloud, { readonly brand: unique symbol }>(
  "@pakshi/cli/NotOnCloud",
)("NotOnCloud", { message: Schema.String }) {}

/** For a command that a project on Pakshi Cloud doesn't have yet. `otherwise` is what it says there. */
export const withOwnSite = <A, E, R>(own: Work<A, E, R>, otherwise: string) =>
  forCommand(
    Effect.gen(function* () {
      const site = yield* readProject;
      if (!("account" in site)) return yield* new NotOnCloud({ message: otherwise });
      return yield* inAccount(own, site);
    }),
  );

class OnlyOnCloud extends Schema.TaggedError<OnlyOnCloud, { readonly brand: unique symbol }>(
  "@pakshi/cli/OnlyOnCloud",
)("OnlyOnCloud", { message: Schema.String }) {}

/**
 * For a command that only a project on Pakshi Cloud has. `otherwise` is what it says for a site in
 * its owner's Cloudflare account.
 */
export const withProject = <A, E extends KnownError, R>(
  otherwise: string,
  onCloud: (project: CloudProject) => Effect.Effect<A, E, R | HttpClient>,
) => withSiteOrProject(() => new OnlyOnCloud({ message: otherwise }), onCloud);
