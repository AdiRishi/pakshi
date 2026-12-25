import { Account, Cloudflare, Progress } from "@repo/deploy";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import type { HttpClient } from "effect/http/HttpClient";
import * as Layer from "effect/Layer";

import { type Project, readProject } from "./project.ts";
import { SignInLayer } from "./sign-in.ts";

const CloudflareLayer = Cloudflare.layer.pipe(
  Layer.provide(SignInLayer),
  Layer.provideMerge(FetchHttpClient.layer),
);

/** Runs something for the site in this folder, in its owner's account. */
export const withSite = <A, E, R>(
  work: (project: Project) => Effect.Effect<A, E, R | Account | Cloudflare | HttpClient>,
) =>
  Effect.gen(function* () {
    const project = yield* readProject;
    return yield* work(project).pipe(
      Effect.provideService(Account, { id: project.account }),
      // Standard output is for the answer alone.
      Effect.provideService(Progress, (step) => Console.error(`${step} ...`)),
    );
  }).pipe(Effect.provide(CloudflareLayer));
