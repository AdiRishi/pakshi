import { fromApiToken, Retry } from "@distilled.cloud/cloudflare";
import { listMemberships } from "@distilled.cloud/cloudflare/user";
import {
  recoveryCallback,
  type RecoveryProof,
  type RecoveryStart,
} from "@repo/definition/deployment-api";
import { summary } from "@repo/email/runtime";
import { Refusal } from "@repo/module/runtime";
import { claimProof, decideRecovery, readRecovery, startRecovery } from "@repo/staff/runtime";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { Bindings, isStandalone } from "../bindings.ts";
import { calling } from "../calling.ts";
import { refuseHalfRestored, refuseHalfRewound } from "../releases.ts";
import { orRefuse } from "./only-deployer.ts";

const issuer = "https://dash.cloudflare.com/oauth2";
const scope = "memberships.read";
const administrator = "Super Administrator - All Privileges";
const patience = "20 seconds";

const unconfirmed = (message: string) =>
  new Refusal({ code: "not_allowed", message: `${message} Nothing in Studio has changed.` });
const noAnswer = () => unconfirmed("Cloudflare didn't confirm the authorization.");

const Grant = Schema.Struct({
  access_token: Schema.RedactedFromValue(Schema.NonEmptyString),
  refresh_token: Schema.optionalKey(Schema.RedactedFromValue(Schema.NonEmptyString)),
  scope: Schema.optionalKey(Schema.String),
});

const Memberships = Schema.Array(
  Schema.Struct({
    id: Schema.NonEmptyString,
    status: Schema.String,
    roles: Schema.Array(Schema.String),
    account: Schema.Struct({ id: Schema.String }),
  }),
);

const postForm = (path: "token" | "revoke", body: Record<string, string>) =>
  HttpClientRequest.post(`${issuer}/${path}`).pipe(
    HttpClientRequest.bodyUrlParams(body),
    HttpClient.execute,
    Effect.flatMap(HttpClientResponse.filterStatusOk),
    Effect.timeout(patience),
  );

const revoke = ({
  client,
  grant,
}: {
  readonly client: string;
  readonly grant: typeof Grant.Type;
}) =>
  Effect.forEach(
    (["refresh_token", "access_token"] as const).flatMap((kind) => {
      const token = grant[kind];
      return token ? [{ kind, token }] : [];
    }),
    ({ kind, token }) =>
      postForm("revoke", {
        client_id: client,
        token: Redacted.value(token),
        token_type_hint: kind,
      }).pipe(Effect.retry({ times: 2 })),
    { discard: true },
  ).pipe(
    Effect.mapError(() =>
      unconfirmed(
        "Cloudflare didn't confirm that the temporary access ended. Revoke this OAuth client's access in the Cloudflare dashboard, then start again.",
      ),
    ),
  );

/** The ID of the membership with which somebody just approved this one decision. */
const confirmAdministrator = Effect.fnUntraced(
  function* (
    { client, verifier, accountName }: Effect.Success<ReturnType<typeof claimProof>>,
    code: Redacted.Redacted,
    account: string,
  ) {
    const exchange = postForm("token", {
      grant_type: "authorization_code",
      client_id: client,
      redirect_uri: recoveryCallback.href,
      code: Redacted.value(code),
      code_verifier: verifier,
    }).pipe(
      Effect.flatMap(HttpClientResponse.schemaBodyJson(Grant)),
      Effect.mapError(noAnswer),
      Effect.map((grant) => ({ client, grant })),
    );
    return yield* Effect.acquireUseRelease(
      exchange,
      Effect.fnUntraced(function* ({ grant }) {
        const granted = grant.scope?.split(" ") ?? [scope];
        if (!granted.every((one) => one === scope || one === "openid"))
          return yield* unconfirmed(
            "This OAuth client was given more than permission to read memberships. Limit it to Memberships Read.",
          );
        const { result } = yield* listMemberships({
          account: { name: accountName },
          status: "accepted",
          perPage: 50,
        }).pipe(
          Retry.none,
          Effect.provide(fromApiToken({ apiToken: grant.access_token })),
          Effect.timeout(patience),
          Effect.mapError(noAnswer),
        );
        const memberships = yield* Schema.decodeUnknownEffect(Memberships)(result).pipe(
          Effect.mapError(noAnswer),
        );
        const here = memberships.filter((one) => one.account.id === account);
        const [membership] = here;
        if (
          here.length !== 1 ||
          membership?.status !== "accepted" ||
          !membership.roles.includes(administrator)
        )
          return yield* unconfirmed(
            "This needs an accepted Super Administrator of the Cloudflare account that runs the site.",
          );
        return membership.id;
      }),
      revoke,
    );
  },
  // The code and the tokens must not follow a redirect to another address.
  Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
  Effect.provideService(HttpClient.TracerPropagationEnabled, false),
  Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
);

/** Says from the deployed Worker, and not from the command, whose approval counts. */
const standaloneAccount = Effect.gen(function* () {
  const bound = yield* Bindings;
  if (!isStandalone(bound))
    return yield* new Refusal({
      code: "not_allowed",
      message: "Only a standalone site can recover Studio through its Cloudflare account.",
    });
  if (!bound.PAKSHI_ACCOUNT)
    return yield* new Refusal({
      code: "condition",
      message: "This Runtime doesn't know its Cloudflare account. Deploy the site again first.",
    });
  yield* refuseHalfRestored;
  yield* refuseHalfRewound;
  return { account: bound.PAKSHI_ACCOUNT, studio: bound.STUDIO_ADDRESS };
});

const noticesOf = Effect.fnUntraced(function* (communication: string) {
  const notices = { accepted: 0, waiting: 0, failed: 0 };
  for (const { state, count } of yield* summary({ communication })) {
    if (state === "accepted" || state === "captured") notices.accepted += count;
    else if (state === "queued" || state === "retrying") notices.waiting += count;
    else notices.failed += count;
  }
  return notices;
});

const isNoticed = Effect.gen(function* () {
  const { request } = yield* readRecovery;
  return request !== null && (yield* noticesOf(request.notice)).accepted > 0;
});

const readStatus = Effect.gen(function* () {
  const { account, studio } = yield* standaloneAccount;
  const { request, lastCompletedAt } = yield* readRecovery;
  if (!request) return { account, studio, lastCompletedAt, pending: null };
  const { id, email, displaced, reason, requestedAt, deadline, expiresAt, state, invitation } =
    request;
  return {
    account,
    studio,
    lastCompletedAt,
    pending: {
      id,
      email,
      displaced,
      reason,
      requestedAt,
      deadline,
      expiresAt,
      state,
      invitation,
      notices: yield* noticesOf(request.notice),
    },
  };
});

const inCall = <A, E, R>(work: Effect.Effect<A, E, R>) =>
  orRefuse(calling({ actor: "business" }, work));

export const recoveryStatus = inCall(readStatus);

export const beginRecovery = Effect.fnUntraced(function* (input: typeof RecoveryStart.Type) {
  yield* standaloneAccount;
  const { state, verifier, expiresAt } = yield* startRecovery(input, yield* isNoticed);
  const digest = yield* Effect.promise(() =>
    crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)),
  );
  const authorize = new URL(`${issuer}/auth`);
  authorize.search = new URLSearchParams({
    response_type: "code",
    client_id: input.client,
    redirect_uri: recoveryCallback.href,
    scope,
    state,
    code_challenge: new Uint8Array(digest).toBase64({
      alphabet: "base64url",
      omitPadding: true,
    }),
    code_challenge_method: "S256",
    prompt: "consent",
  }).toString();
  return { authorize: authorize.href, expiresAt };
}, inCall);

export const confirmRecovery = Effect.fnUntraced(function* ({
  state,
  code,
}: typeof RecoveryProof.Type) {
  const { account } = yield* standaloneAccount;
  const proof = yield* claimProof(state);
  const claimant = yield* confirmAdministrator(proof, code, account);
  // The site can have been rewound, and the staff changed, while Cloudflare answered.
  yield* standaloneAccount;
  const url = yield* decideRecovery(proof.decision, claimant, yield* isNoticed);
  return { status: yield* readStatus, url };
}, inCall);
