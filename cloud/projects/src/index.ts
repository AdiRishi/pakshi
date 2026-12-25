import { Account, Cloudflare, Credentials, Progress, type RuntimeBuild } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import type * as Schema from "effect/Schema";

import { offerBuild, UploadKeys } from "./builds/offer.ts";
import { publishRuntime } from "./builds/runtimes.ts";
import { converge } from "./deploy/converge.ts";
import { isNameTaken } from "./deploy/look.ts";
import type { Wanted } from "./deploy/step.ts";
import { linkForAccount, linkForOwner, openLiveRuntime } from "./live-runtime.ts";
import { type Installation, Platform, type Project } from "./platform.ts";
import { reconcile } from "./reconcile.ts";
import { Refused } from "./refused.ts";
import { deleteSecret, listSecrets, type SecretReader, setSecret } from "./secrets.ts";

export type { Outcome } from "./deploy/converge.ts";
export type { Wanted } from "./deploy/step.ts";
export { Installation, type Project } from "./platform.ts";
export type { SecretReader } from "./secrets.ts";

export interface CloudSettings {
  readonly installation: Installation;
  /** The Cloudflare account of the projects. */
  readonly account: string;
  /** Lets this program change Workers, D1, R2 and KV there. */
  readonly token: string;
  /** Every project's own secrets follow from it. Never change it. */
  readonly masterSecret: string;
  /** For R2's S3 API. They only sign the addresses for uploads. */
  readonly uploadKeys: { readonly id: string; readonly secret: string };
  /** Instead of the global one. */
  readonly fetch?: typeof globalThis.fetch;
}

/** Every method rejects if the platform itself fails, which nobody but its operator can change. */
export function openCloud(settings: CloudSettings) {
  const { installation, account, token, masterSecret, uploadKeys } = settings;
  const layer = Cloudflare.layer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.succeed(Platform, { ...installation, masterSecret: Redacted.make(masterSecret) }),
        Layer.succeed(Account, { id: account }),
        Layer.succeed(Credentials, { token: Effect.succeed(Redacted.make(token)) }),
        Layer.succeed(UploadKeys, {
          id: uploadKeys.id,
          secret: Redacted.make(uploadKeys.secret),
        }),
        FetchHttpClient.layer.pipe(
          Layer.provideMerge(
            Layer.succeed(FetchHttpClient.Fetch, settings.fetch ?? globalThis.fetch),
          ),
        ),
      ),
    ),
  );
  const run = <A, E>(work: Effect.Effect<A, E, Layer.Success<typeof layer>>) =>
    Effect.runPromise(Effect.provide(work, layer));
  const orRefused = <A, E, R>(work: Effect.Effect<A, E | Refused, R>) =>
    work.pipe(
      Effect.catchIf(
        (error) => error instanceof Refused,
        ({ reason }) => Effect.succeed({ refused: reason }),
      ),
    );

  return {
    /** See `converge.ts`. `wanted` reads the project's record, and `report` hears each step. */
    converge: (
      project: Project,
      {
        wanted,
        report = async () => {},
      }: {
        readonly wanted: () => Promise<Wanted | null>;
        readonly report?: (step: string) => Promise<void>;
      },
    ) =>
      run(
        converge(project, Effect.promise(wanted)).pipe(
          Effect.provideService(Progress, (step) => Effect.promise(() => report(step))),
        ),
      ),
    /** See `offer.ts`. */
    offerBuild: (project: Project, manifest: Schema.Json) =>
      run(orRefused(offerBuild(project, manifest))),
    isNameTaken: (name: string) => run(isNameTaken(name)),
    setSecret: (
      project: Project,
      secret: { readonly name: string; readonly value: string; readonly reader: SecretReader },
    ) => run(orRefused(setSecret(project, { ...secret, value: Redacted.make(secret.value) }))),
    listSecrets: (project: Project) => run(listSecrets(project)),
    /** `false` if there was no such secret. */
    deleteSecret: (project: Project, name: string) => run(orRefused(deleteSecret(project, name))),
    /** See `live-runtime.ts`. */
    openLiveRuntime: (project: Project) => run(orRefused(openLiveRuntime(project))),
    linkForOwner: (project: Project, email: string) => run(orRefused(linkForOwner(project, email))),
    linkForAccount: (project: Project, email: string) =>
      run(orRefused(linkForAccount(project, email))),
    reconcile: (projects: readonly (Project & { readonly online: boolean })[]) =>
      run(reconcile(projects)),
    publishRuntime: (runtime: RuntimeBuild) => run(publishRuntime(runtime)),
  };
}
export type Cloud = ReturnType<typeof openCloud>;
