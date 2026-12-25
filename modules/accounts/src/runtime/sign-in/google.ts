import { Settings } from "@repo/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { hash } from "../sessions/secrets.ts";

export const googleSettings = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"] as const;
export const googlePath = "/pakshi/sign-in/google";
export const googleOrigin = "https://accounts.google.com";

/** The visitor changed their mind, or Google's answer can't be trusted. */
export class GoogleRefused extends Schema.TaggedError<
  GoogleRefused,
  { readonly brand: unique symbol }
>("@repo/accounts/GoogleRefused")("GoogleRefused", { message: Schema.String }) {}

/** Three values that Google sends back or checks. All come from the secret in the cookie. */
const proofs = (secret: string) =>
  Effect.all({
    state: hash("google state", secret),
    nonce: hash("google nonce", secret),
    verifier: hash("google verifier", secret),
  });

const challengeFor = (verifier: string) =>
  Effect.promise(async () => {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
    return new Uint8Array(digest).toBase64({ alphabet: "base64url", omitPadding: true });
  });

const redirectUri = (page: URL) => new URL(googlePath, page).href;

/** Google's page, where the visitor chooses an account. */
export const googleAddress = Effect.fnUntraced(function* (page: URL, secret: string) {
  const { state, nonce, verifier } = yield* proofs(secret);
  const address = new URL("/o/oauth2/v2/auth", googleOrigin);
  address.search = new URLSearchParams({
    client_id: Redacted.value(yield* (yield* Settings).get("GOOGLE_CLIENT_ID")),
    redirect_uri: redirectUri(page),
    response_type: "code",
    scope: "openid email",
    state,
    nonce,
    code_challenge: yield* challengeFor(verifier),
    code_challenge_method: "S256",
    prompt: "select_account",
  }).toString();
  return address;
});

const Tokens = Schema.Struct({ id_token: Schema.String });
const Claims = Schema.fromJsonString(
  Schema.Struct({
    iss: Schema.Literals([googleOrigin, "accounts.google.com"]),
    aud: Schema.String,
    exp: Schema.Finite,
    nonce: Schema.String,
    email: Schema.String,
    email_verified: Schema.Boolean,
    /** The company whose Google Workspace the address belongs to. */
    hd: Schema.optionalKey(Schema.String),
  }),
);

/**
 * The token comes from Google itself over HTTPS, so OpenID Connect lets us trust it without checking
 * its signature.
 */
const readClaims = (token: string) =>
  Effect.try(() =>
    new TextDecoder().decode(
      Uint8Array.fromBase64(token.split(".")[1] ?? "", { alphabet: "base64url" }),
    ),
  ).pipe(Effect.flatMap(Schema.decodeEffect(Claims)));

/** Asks Google whose address it is. */
export const askGoogle = Effect.fn("askGoogle")(
  function* (page: URL, secret: string) {
    const refused = (message: string) => new GoogleRefused({ message });
    const { state, nonce, verifier } = yield* proofs(secret);
    const code = page.searchParams.get("code");
    if (page.searchParams.get("state") !== state)
      return yield* refused("The answer belongs to another browser.");
    if (code === null)
      return yield* refused(page.searchParams.get("error") ?? "The answer has no code.");

    const settings = yield* Settings;
    const clientId = Redacted.value(yield* settings.get("GOOGLE_CLIENT_ID"));
    const request = HttpClientRequest.post("https://oauth2.googleapis.com/token").pipe(
      HttpClientRequest.bodyUrlParams({
        grant_type: "authorization_code",
        code,
        code_verifier: verifier,
        redirect_uri: redirectUri(page),
        client_id: clientId,
        client_secret: Redacted.value(yield* settings.get("GOOGLE_CLIENT_SECRET")),
      }),
    );
    const { id_token } = yield* (yield* HttpClient.HttpClient)
      .execute(request)
      .pipe(
        Effect.flatMap(HttpClientResponse.filterStatusOk),
        Effect.flatMap(HttpClientResponse.schemaBodyJson(Tokens)),
        Effect.timeout("10 seconds"),
      );
    const claims = yield* readClaims(id_token);
    const now = yield* Clock.currentTimeMillis;
    if (claims.aud !== clientId || claims.nonce !== nonce || claims.exp * 1000 <= now)
      return yield* refused("The token is for somebody else, or too old.");
    if (!claims.email_verified) return yield* refused("Google hasn't checked this address.");
    return {
      email: claims.email,
      /**
       * Google runs these mailboxes. It checked any other address only once, perhaps years ago, and
       * it can have a new owner since.
       */
      isCertain: claims.email.toLowerCase().endsWith("@gmail.com") || claims.hd !== undefined,
    };
  },
  // A setting that is missing is for the owner of the site to repair, and stays a defect.
  Effect.catchTags({
    HttpClientError: (error) => Effect.fail(new GoogleRefused({ message: error.message })),
    SchemaError: () =>
      Effect.fail(new GoogleRefused({ message: "Google's answer has a new form." })),
    TimeoutError: () => Effect.fail(new GoogleRefused({ message: "Google didn't answer." })),
    UnknownError: () => Effect.fail(new GoogleRefused({ message: "Google's token is damaged." })),
  }),
);
