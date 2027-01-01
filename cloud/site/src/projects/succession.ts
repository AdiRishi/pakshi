import { hashOf, Refused, NotNow } from "@repo/cloud-contract";
import type { Succession, SuccessionResult } from "@repo/definition/deployment-api";
import { minute } from "@repo/definition/time";
import { inboxOf } from "@repo/definition/values";
import type { BatchOf, RecordOf, ChangesOf } from "pakshi";

import { ignore } from "../data/refusals";
import { noteIn } from "../deeds/note";
import { newCode, readCode } from "../people/codes";
import { onlyWhileOwner } from "../people/ownership";
import {
  checkCaller,
  openAsAdministrator,
  openForMaintenance,
  openProjectFor,
} from "../people/people";
import { isKeptOut } from "../people/removal";
import { type By, authorize, hasChanged, save } from "../people/save";
import { foundIn, limitTo, openPlatform } from "../platform";
import { site } from "../site";
import { atRest } from "./record";
import { type Claim, notify, recipients } from "./succession-notices";

type Project = RecordOf<typeof site.system.data.projects>;
type Result = typeof SuccessionResult.Type;
type Batch = BatchOf<typeof site.system>;
type Account = { readonly id: string };
type Target = { readonly name: string; readonly operator: boolean };
export const choices = ["request", "invite", "handoff", "finish", "cancel", "object"] as const;

interface Decision extends Target {
  readonly projectId: string;
  readonly ownership: number;
  readonly claim: string | null;
  readonly choice: (typeof choices)[number];
  readonly email: string | null;
  readonly displaced: string | null;
  readonly reason: string | null;
  readonly method: "records" | "contact" | null;
  readonly evidence: string | null;
  readonly verified: boolean;
  readonly invitation: string | null;
}
const refuse = (reason: string) => new Refused({ reason });
const generation = (project: Project) =>
  project.nextOwnership ?? project.studioOwnership ?? project.ownership;

async function open(account: Account, { name, operator }: Target) {
  const project = operator
    ? await openForMaintenance(account, name)
    : await openProjectFor(account, name, "studio.recovery");
  const claim = project.studioClaim
    ? await site.system.data.studioClaims.get({ id: project.studioClaim })
    : null;
  return { project, claim };
}

async function send(
  project: Project,
  id: string,
  decision: (typeof Succession.Type)["decision"],
  allow: () => Promise<boolean>,
) {
  return foundIn(
    await openPlatform().succession(
      { id: project.id, name: project.name },
      { id, ownership: generation(project), decision },
      allow,
    ),
  ).result;
}

async function inspect(project: Project, claim: Claim, kind: "read" | "object" = "read") {
  return send(project, claim.id, { kind }, async () => {
    const current = await site.system.data.projects.get({ id: project.id });
    return (
      current?.studioClaim === claim.id &&
      current.ownership === claim.ownership &&
      !current.nextOwnership
    );
  });
}

export async function viewRecovery(account: Account, target: Target) {
  const { project, claim } = await open(account, target);
  const { id: projectId, name, ownership } = project;
  const base = { projectId, name, ownership, operator: target.operator };
  if (!claim) return { ...base, claim: null };
  const result = await inspect(project, claim);
  await checkCaller(project);
  const invitation = result.state === "pending" ? result.invitation : null;
  const changed =
    claim.restore !== (await site.system.restoreId()) ||
    result.state === "absent" ||
    result.state === "changed";
  return {
    ...base,
    claim: {
      canReview: claim.deadline !== null && claim.deadline <= site.now(),
      id: claim.id,
      reason: claim.reason,
      by: claim.by,
      requester: claim.requester === account.id,
      email: claim.email,
      displaced: claim.displaced,
      deadline: claim.deadline,
      delivery: claim.delivery,
      failed: claim.failed,
      state:
        result.state === "completed"
          ? "completed"
          : result.state === "frozen" || claim.state === "freezing" || claim.state === "frozen"
            ? "frozen"
            : changed
              ? "changed"
              : claim.state,
      invitation: invitation && {
        id: invitation.id,
        accepted: invitation.accepted,
        expiresAt: invitation.expiresAt,
      },
      review: target.operator ? claim.review : null,
    },
  };
}

async function verify(
  { actor: { email, accountId }, right }: By,
  action: Decision,
  version: string | null,
  restore: string | null,
  typed: string | null,
) {
  const digest = (code: string) =>
    hashOf(JSON.stringify([email, right, action, version, restore, code]));
  const checks = site.system.data.studioChecks;
  await limitTo(20, "studio-proof", accountId);
  const current = await checks.get({ id: accountId });
  if (typed === null) {
    const code = newCode();
    const values = { digest: digest(code), until: new Date(site.now().getTime() + 10 * minute) };
    if (current) await checks.update(current.id, values);
    else await checks.create(values, { id: accountId });
    await site.system.email.send({
      to: email,
      secret: true,
      subject: `Confirm Studio recovery on ${action.name}`,
      text: `Use ${code} within ten minutes to confirm "${action.choice}" for ${action.name}. Never give this code to someone else.`,
    });
    return null;
  }
  if (!current || current.digest !== digest(readCode(typed)) || current.until <= site.now())
    throw refuse("Request a new code for this decision.");
  return (data: Batch) =>
    data.studioChecks.delete(accountId, {
      forever: true,
      if: { version: current.version, until: { gt: site.now() } },
    });
}

/** The engine holds the project lease when this runs. Membership changes use the same batch guards. */
function authorizeReview(
  project: Project & By,
  claim: Claim,
  reviewer: By,
  proof: (data: Batch) => void,
  decision: string,
  changes: ChangesOf<typeof site.system.data.studioClaims>,
) {
  return authorize(() =>
    save(
      reviewer,
      (data) => {
        proof(data);
        onlyWhileOwner(data, {
          id: claim.membership,
          organizationId: claim.organizationId,
          ownerTerm: claim.term,
        });
        data.projects.update(
          project.id,
          { studioClaim: claim.id },
          { if: { ...atRest, version: project.version, rewindId: null } },
        );
        data.studioClaims.update(claim, changes);
        noteIn(data, project.actor, {
          what: "studio.recovery",
          project,
          about: `${decision} ${claim.id}`,
        });
      },
      {
        ifAccountsActive: [
          { id: reviewer.actor.accountId, verifiedEmail: reviewer.actor.email },
          { id: claim.requester, verifiedEmail: claim.by },
        ],
      },
    ),
  );
}

async function request(
  project: Awaited<ReturnType<typeof openProjectFor>>,
  action: Decision,
  proof: (data: Batch) => void,
  restore: string | null,
) {
  const { actor, right, id, name, ownership, organizationId, version } = project;
  const email = action.email?.trim().toLowerCase();
  const displaced = action.displaced?.trim().toLowerCase() || null;
  const reason = action.reason?.trim();
  if (!reason || !email || !action.verified || (await isKeptOut(email)))
    throw refuse("Name an eligible successor and explain why no Studio owner can act.");
  const claimId = crypto.randomUUID();
  const start = authorize(() =>
    save(
      { actor, right },
      (data) => {
        proof(data);
        data.projects.update(
          id,
          { studioClaim: claimId, studioOwnership: generation(project), nextOwnership: null },
          {
            if: {
              ...atRest,
              version,
              ownership,
              rewindId: null,
              studioClaim: null,
              nextOwnership: project.nextOwnership,
            },
          },
        );
        data.studioClaims.create(
          {
            projectId: id,
            name,
            organizationId,
            ownership,
            generation: generation(project),
            restore,
            requester: actor.accountId,
            by: actor.email,
            membership: right.id,
            term: right.ownerTerm,
            email,
            displaced,
            reason,
            state: "opening",
          },
          { id: claimId },
        );
        noteIn(data, actor, { what: "studio.recovery", project, about: `request ${claimId}` });
      },
      { ifAccountsActive: [{ id: actor.accountId, verifiedEmail: actor.email }] },
    ),
  );
  const result = await send(project, claimId, { kind: "request", email, displaced }, start).catch(
    async (error) => {
      if (error instanceof Refused) {
        await site.system
          .batch((data) => {
            data.projects.update(id, { studioClaim: null }, { if: { studioClaim: claimId } });
            data.studioClaims.update(
              claimId,
              { state: "cancelled", endedAt: site.now() },
              { if: { state: "opening" } },
            );
          })
          .catch(ignore("condition"))
          .catch(ignore("not_found"));
      }
      throw error;
    },
  );
  if (result.state !== "pending") throw hasChanged();
  const claim = await site.system.data.studioClaims.get({ id: claimId });
  if (claim?.state === "opening") await beginNotices(claim, result.contacts);
}

async function beginNotices(claim: Claim, addresses: readonly string[]) {
  const contacts = await recipients(claim.organizationId, addresses);
  await site.system.data.studioClaims.update(claim, {
    contacts,
    pending: contacts,
    needsNotice: true,
  });
  const saved = await site.system.data.studioClaims.get({ id: claim.id });
  if (saved) await notify(saved);
}

async function complete(claim: Claim, result: Extract<Result, { state: "completed" }>) {
  const contacts = await recipients(claim.organizationId, [
    ...(claim.contacts ?? []).map((c) => c.email),
    claim.email,
  ]);
  await site.system
    .batch((data) => {
      data.studioClaims.update(
        claim.id,
        {
          state: "completed",
          outcome: result.member,
          endedAt: new Date(result.at),
          pending: contacts,
          needsNotice: true,
        },
        { if: { state: "finishing" } },
      );
      data.projects.update(
        claim.projectId,
        { studioClaim: null, needsOwner: false },
        { if: { studioClaim: claim.id } },
      );
    })
    .catch(ignore("condition"));
  const saved = await site.system.data.studioClaims.get({ id: claim.id });
  if (saved?.state === "completed") await notify(saved);
}

export async function decide(account: Account, action: Decision, code: string | null) {
  const { project, claim } = await open(account, action);
  const { actor, right, id, version, ownership } = project;
  const { choice, operator } = action;
  const approving = choice === "invite" || choice === "handoff";
  if (
    id !== action.projectId ||
    ownership !== action.ownership ||
    project.studioClaim !== action.claim ||
    (project.nextOwnership !== null && (choice !== "request" || project.offerId !== null)) ||
    !project.liveBuildId ||
    project.takenOffline ||
    project.dataGoesAt ||
    project.rewindId ||
    project.restoring ||
    project.run
  )
    throw refuse(
      "Check that this is the current live site and that no transfer or restore is in progress.",
    );
  if ((approving && !operator) || ((choice === "finish" || choice === "request") && operator))
    throw hasChanged();
  const restore = await site.system.restoreId();
  if (choice === "request") {
    if (claim || right.from !== "memberships" || !("role" in project)) throw hasChanged();
    const proof = await verify(project, action, null, restore, code);
    if (!proof) return { sent: true };
    await request(project, action, proof, restore);
    return { sent: false };
  }
  if (
    !claim ||
    claim.projectId !== id ||
    claim.organizationId !== project.organizationId ||
    claim.ownership !== ownership ||
    claim.generation !== generation(project)
  )
    throw hasChanged();
  if (claim.state === "finishing") {
    const result = await inspect(project, claim);
    if (result.state === "completed") {
      await complete(claim, result);
      return { sent: false };
    }
  }
  if (claim.state === "freezing" || claim.state === "frozen") throw hasChanged();
  if (choice === "object") {
    const result = await send(
      project,
      claim.id,
      { kind: "object" },
      authorize(() =>
        save({ actor, right }, (data) => {
          data.projects.update(id, { studioClaim: claim.id }, { if: { version } });
          data.studioClaims.update(claim, {
            state: "freezing",
            outcome: actor.email,
            pending: null,
            needsNotice: false,
          });
          noteIn(data, actor, { what: "studio.recovery", project, about: `objection ${claim.id}` });
        }),
      ),
    );
    await confirmFreeze(claim, result);
    return { sent: false };
  }
  if (!operator && claim.requester !== actor.accountId) throw hasChanged();
  if (choice === "cancel") {
    const proof = await verify(project, action, claim.version, restore, code);
    if (!proof) return { sent: true };
    const result = await send(
      project,
      claim.id,
      { kind: "cancel" },
      authorize(() =>
        save(
          { actor, right },
          (data) => {
            proof(data);
            data.projects.update(id, { studioClaim: claim.id }, { if: { version } });
            data.studioClaims.update(claim, { outcome: actor.email });
            noteIn(data, actor, { what: "studio.recovery", project, about: `cancel ${claim.id}` });
          },
          { ifAccountsActive: [{ id: actor.accountId, verifiedEmail: actor.email }] },
        ),
      ),
    );
    if (result.state !== "absent") throw hasChanged();
    await save(null, (data) => {
      data.projects.update(id, { studioClaim: null }, { if: { studioClaim: claim.id } });
      data.studioClaims.update(claim.id, {
        state: "cancelled",
        endedAt: site.now(),
        pending: null,
        needsNotice: false,
      });
    });
    return { sent: false };
  }
  if (
    claim.restore !== restore ||
    !claim.deadline ||
    claim.deadline > site.now() ||
    (await isKeptOut(claim.email))
  )
    throw refuse("Check the claim and wait at least 24 hours after the notices.");
  const current = await inspect(project, claim);
  if (current.state !== "pending" || (current.invitation?.id ?? null) !== action.invitation)
    throw hasChanged();
  if (approving) {
    if (
      !action.method ||
      !action.evidence?.trim() ||
      !action.verified ||
      actor.accountId === claim.requester ||
      [claim.by, claim.email, claim.displaced].some(
        (one) => one && inboxOf(one) === inboxOf(actor.email),
      )
    )
      throw refuse(
        "An independent administrator must confirm prior business evidence and the intended recipient.",
      );
    const proof = await verify(project, action, claim.version, restore, code);
    if (!proof) return { sent: true };
    const reviewId = crypto.randomUUID();
    const review = {
      account: actor.accountId,
      email: actor.email,
      administrator: right.id,
      method: action.method,
      reference: action.evidence,
      at: site.now(),
      handoff: choice === "handoff",
    };
    const result = await send(
      project,
      claim.id,
      { kind: "invite", previous: action.invitation },
      authorizeReview(project, claim, { actor, right }, proof, choice, {
        state: "reviewed",
        review,
        reviewId,
        invitation: null,
        delivery: "unknown",
      }),
    );
    if (result.state !== "pending" || !result.invitation?.url) throw hasChanged();
    const { url, expiresAt, id: invitation } = result.invitation;
    await save(null, (data) => {
      data.studioClaims.update(
        claim.id,
        { invitation, delivery: review.handoff ? "private" : "unknown" },
        { if: { state: "reviewed", reviewId } },
      );
    });
    if (!review.handoff) {
      let delivery: string;
      try {
        await site.system.email.send({
          to: claim.email,
          secret: true,
          subject: `Studio ownership on ${project.name}`,
          text: `Sign in or set up your own account within one hour to accept. The organization owner must then confirm the change.\n\n${url}`,
        });
        delivery = "queued";
      } catch {
        delivery = "failed";
      }
      await site.system.data.studioClaims
        .update(claim.id, { delivery }, { if: { state: "reviewed", reviewId } })
        .catch(ignore("condition"));
    }
    await checkCaller(project);
    return review.handoff ? { sent: false, url, expiresAt } : { sent: false };
  }
  const { review } = claim;
  if (
    choice !== "finish" ||
    !review ||
    !current.invitation?.accepted ||
    current.invitation.id !== claim.invitation ||
    right.id !== claim.membership ||
    right.from !== "memberships" ||
    actor.email !== claim.by ||
    right.ownerTerm !== claim.term
  )
    throw hasChanged();
  const reviewer = await openAsAdministrator({ id: review.account });
  if (reviewer.right.id !== review.administrator || reviewer.actor.email !== review.email)
    throw hasChanged();
  const proof = await verify(project, action, claim.version, restore, code);
  if (!proof) return { sent: true };
  const result = await send(
    project,
    claim.id,
    { kind: "finish", invitation: current.invitation.id },
    authorizeReview(project, claim, reviewer, proof, choice, { state: "finishing" }),
  );
  if (result.state !== "completed") throw hasChanged();
  await complete(claim, result);
  return { sent: false };
}

async function confirmFreeze(claim: Claim, result: Result) {
  if (result.state !== "frozen" && result.state !== "absent") throw hasChanged();
  await site.system.data.studioClaims
    .update(claim.id, { state: "frozen" }, { if: { state: "freezing" } })
    .catch(ignore("condition"));
}

/** Retry objections and read receipts. Never replay an approval in a job. */
export async function reconcileClaims() {
  const { studioClaims, projects } = site.system.data;
  for await (const claim of studioClaims.all({
    where: { state: { in: ["opening", "finishing", "freezing"] } },
  })) {
    const project = await projects.get({ id: claim.projectId });
    if (
      project?.studioClaim !== claim.id ||
      project.run ||
      project.rewindId ||
      project.restoring ||
      project.takenOffline
    )
      continue;
    const result = await inspect(
      project,
      claim,
      claim.state === "freezing" ? "object" : "read",
    ).catch((error) => {
      if (error instanceof Refused || error instanceof NotNow) return null;
      throw error;
    });
    if (!result) continue;
    if (claim.state === "freezing") await confirmFreeze(claim, result);
    else if (result.state === "completed") await complete(claim, result);
    else if (result.state === "frozen") {
      await studioClaims
        .update(claim, { state: "frozen", needsNotice: false, pending: null })
        .catch(ignore("condition"));
    } else if (claim.state === "finishing") {
      // A read under the project lease has ruled out a committed grant. Only a new decision can finish.
      await studioClaims.update(claim, { state: "reviewed" }).catch(ignore("condition"));
    } else if (result.state === "pending" && claim.state === "opening" && !claim.contacts)
      await beginNotices(claim, result.contacts);
  }
  for await (const claim of studioClaims.all({ where: { needsNotice: true } })) await notify(claim);
}
