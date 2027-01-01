import { createToken } from "@distilled.cloud/cloudflare/accounts";
import { Account, AccountId } from "@repo/deploy";
import { call } from "@repo/deploy/shared";
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stdio from "effect/Stdio";

import { browserLogin } from "../sign-in.ts";
import { cloudflareDiagnostic } from "./diagnostics.ts";
import { HostError } from "./questions.ts";

// Cloudflare's permission group IDs are stable across accounts.
const accountPermissions = {
  "workers-scripts.write": "e086da7e2179491d91ee5f35b3ca210a",
  "workers-r2.write": "bf7481a1826f439697cb59a20b22293e",
  "challenge-widgets.write": "755c05aa014b4f9ab263aa80b8167bd8",
  "ai-search.write": "384a77ea7c2e47d898715dc6a064f3f4",
  "artifacts.write": "f9e1ba803b8d4d52b4d4184825b07a28",
  "workers-observability.read": "66c1ed49f4ed46098b75696a6d4ee3c9",
};
const certificates = { "ssl-and-certificates.write": "c03055bc037c4ea9afb9a9f104b7b721" };

export const hostAccess = Effect.fnUntraced(function* (action: "host" | "token" | "admin") {
  const given = yield* Config.Redacted("CLOUDFLARE_API_TOKEN").pipe(Config.withDefault(null));
  if (given && Redacted.value(given).trim()) return { kind: "account", token: given } as const;
  if (!(yield* (yield* Stdio.Stdio).stdinIsTerminal))
    return yield* new HostError({
      message:
        "Run in a terminal to sign in through Cloudflare, or set CLOUDFLARE_API_TOKEN for unattended use.",
    });
  yield* Console.error(
    "Sign in to Cloudflare in your browser and approve the requested permissions.",
  );
  const scopes = ["zone.read"];
  if (action === "admin") scopes.push("workers-scripts.write", "workers-r2.write");
  else
    scopes.push(
      "account_api_tokens:create",
      ...Object.keys(accountPermissions),
      ...Object.keys(certificates),
    );
  if (action === "host")
    scopes.push(
      "workers-kv-storage.write",
      "secrets-store.write",
      "email-sending.write",
      "workers-routes.write",
      "dns.write",
    );
  const token = yield* browserLogin(scopes).pipe(
    Effect.mapError(
      () =>
        new HostError({
          message:
            "Cloudflare sign-in was declined or did not finish. Run the command again and approve the requested permissions.",
        }),
    ),
  );
  return { kind: "browser", token } as const;
});

export type HostAccess = Effect.Success<ReturnType<typeof hostAccess>>;

const Policy = Schema.Struct({
  effect: Schema.String,
  permissionGroups: Schema.Array(Schema.Struct({ id: Schema.String })),
  resources: Schema.JsonObject,
});
const Created = Schema.Struct({
  id: AccountId,
  name: Schema.String,
  status: Schema.String,
  policies: Schema.Array(Policy),
  value: Schema.Redacted(Schema.NonEmptyString),
});

const policy = (resource: string, permissions: Record<string, string>) => ({
  effect: "allow",
  resources: { [resource]: "*" },
  permissionGroups: Object.values(permissions).map((id) => ({ id })),
});

const grants = (policies: readonly (typeof Policy.Type)[]) =>
  new Set(
    policies.map(({ effect, resources, permissionGroups }) => ({
      effect,
      resources,
      permissions: new Set(permissionGroups.map(({ id }) => id)),
    })),
  );

export const engineToken = Effect.fnUntraced(function* (
  access: HostAccess,
  engine: string,
  zone: string | null,
) {
  if (access.kind === "account") return access.token;

  const { id } = yield* Account;
  const policies = [policy(`com.cloudflare.api.account.${id}`, accountPermissions)];
  if (zone) policies.push(policy(`com.cloudflare.api.account.zone.${zone}`, certificates));
  const name = `Pakshi ${engine} ${crypto.randomUUID()}`;
  yield* Console.error(`Creating account token "${name}". Keep this name for recovery.`);
  const created = yield* call({
    doing: "create the engine's account token",
    permission: "Account API Tokens: Edit",
    operation: createToken({ accountId: id, name, policies }),
    once: true,
    answer: Created,
  }).pipe(
    Effect.mapError((error) =>
      error._tag !== "CloudflareError" || error.status === 403
        ? new HostError({
            message:
              "Cloudflare denied token creation. Ask an account administrator for API Token Provisioning and the requested service permissions.",
          })
        : new HostError({
            message: `Cloudflare didn't confirm token creation.${cloudflareDiagnostic(error)} The engine has not received it.`,
            advice: `If "${name}" appears in Account API Tokens, revoke it before retrying.`,
          }),
    ),
  );
  if (
    created.name !== name ||
    created.status !== "active" ||
    !Equal.equals(grants(created.policies), grants(policies)) ||
    Redacted.value(created.value) === Redacted.value(access.token)
  )
    return yield* new HostError({
      message: "Cloudflare returned an unexpected account token. The engine has not received it.",
      advice: `Check Account API Tokens and revoke "${name}" before retrying.`,
    });
  return created.value;
});
