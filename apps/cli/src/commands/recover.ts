import type { RecoveryDecision, RecoveryStatus } from "@repo/definition/deployment-api";
import { openRecovery } from "@repo/deploy";
import * as Effect from "effect/Effect";

import { AdministratorSignIn, askAdministrator } from "../administrator-sign-in.ts";
import type { Answer } from "../output.ts";
import type { OwnSite } from "../project.ts";
import { withOwnSite } from "../with-site.ts";

type Status = typeof RecoveryStatus.Type;
type Decision = typeof RecoveryDecision.Type;
type Pending = NonNullable<Status["pending"]>;

const time = (at: number) => new Date(at).toISOString();
const command = (step: string) => `\`npx pakshi recover ${step}\``;

function nextStep({ state, deadline, expiresAt, invitation, email }: Pending) {
  if (state === "frozen")
    return "A Studio owner objected, so the request is frozen. Resolve the dispute with the owners.";
  if (state === "changed")
    return `Studio access changed after the request. Use ${command("cancel")} and start again.`;
  if (state === "expired")
    return `The request is too old. Use ${command("cancel")} and start again.`;
  if (invitation?.accepted)
    return `${email} accepted. Use ${command("finish")} before ${time(invitation.expiresAt)}.`;
  if (invitation)
    return `${email} has until ${time(invitation.expiresAt)} to accept. Use ${command("invite")} to replace the invitation.`;
  return `From ${time(deadline)} until ${time(expiresAt)}, use ${command("invite")}.`;
}

function describe({ account, studio, pending, lastCompletedAt }: Status) {
  const site = `Studio ${studio} in Cloudflare account ${account}`;
  if (!pending)
    return [
      site,
      `No recovery request is open.${lastCompletedAt === null ? "" : ` The last one finished at ${time(lastCompletedAt)}.`}`,
    ];
  const { accepted, waiting, failed } = pending.notices;
  return [
    site,
    `Request ${pending.id} from ${time(pending.requestedAt)}`,
    `New owner: ${pending.email}`,
    `Owner to replace: ${pending.displaced ?? "none"}`,
    `Reason: ${pending.reason}`,
    `Notices to owners: ${accepted} accepted for delivery, ${waiting} waiting, ${failed} failed`,
    `Owners can object until at least ${time(pending.deadline)}.`,
    nextStep(pending),
  ];
}

const answerOf = (status: Status): Answer => ({ text: describe(status).join("\n"), data: status });

const otherwise =
  "On Pakshi Cloud, an organization owner asks for a replacement on the organization's page.";

export const status = withOwnSite(
  ({ name }) => Effect.flatMap(openRecovery(name), (recovery) => recovery.status),
  otherwise,
).pipe(Effect.map(answerOf));

/** `decide` names what the administrator has seen, so that a later change can't slip under it. */
const confirmed = <E>(
  client: string,
  title: string,
  decide: (pending: Pending | null) => Effect.Effect<Decision, E>,
) =>
  withOwnSite(
    Effect.fnUntraced(function* ({ name }: OwnSite) {
      const recovery = yield* openRecovery(name);
      const before = yield* recovery.status;
      const decision = yield* decide(before.pending);
      const lines =
        decision.kind === "request"
          ? [
              ...describe(before).slice(0, 1),
              `New owner: ${decision.email}`,
              `Owner to replace: ${decision.displaced ?? "none"}`,
              `Reason: ${decision.reason}`,
              "Owners can object for 24 hours. Nobody gets access with this step.",
            ]
          : [
              ...describe(before),
              ...(decision.kind === "invite" &&
              decision.unnotified &&
              before.pending?.notices.accepted === 0
                ? [
                    "You are going on without a confirmed notice to the owners. Studio records this.",
                  ]
                : []),
            ];
      const { status } = yield* askAdministrator(
        yield* recovery.start(client, decision),
        { title, lines },
        recovery.confirm,
      );
      return answerOf(status);
    }),
    otherwise,
  );

const noRequest = (message = "No recovery request is open. Nothing changed.") =>
  new AdministratorSignIn({ message });

export const request = ({
  client,
  email,
  replace,
  reason,
}: {
  readonly client: string;
  readonly email: string;
  readonly replace: string | null;
  readonly reason: string;
}) =>
  confirmed(client, "Ask for a new Studio owner", () =>
    Effect.succeed({ kind: "request", email, displaced: replace, reason }),
  );

export const invite = ({
  client,
  link,
  withoutNotice,
}: {
  readonly client: string;
  readonly link: boolean;
  readonly withoutNotice: boolean;
}) =>
  confirmed(client, "Invite the new Studio owner", (pending) =>
    pending
      ? Effect.succeed({
          kind: "invite",
          id: pending.id,
          previous: pending.invitation?.id ?? null,
          handoff: link,
          unnotified: withoutNotice,
        })
      : noRequest(),
  );

export const finish = ({ client }: { readonly client: string }) =>
  confirmed(client, "Make the new Studio owner", (pending) =>
    pending?.invitation?.accepted
      ? Effect.succeed({ kind: "finish", id: pending.id, invitation: pending.invitation.id })
      : noRequest(pending ? "The new owner hasn't accepted a current invitation yet." : undefined),
  );

export const cancel = ({ client }: { readonly client: string }) =>
  confirmed(client, "Withdraw the request for a new Studio owner", (pending) =>
    pending ? Effect.succeed({ kind: "cancel", id: pending.id }) : noRequest(),
  );
