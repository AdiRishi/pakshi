import { hashOf, Refused } from "@repo/cloud-contract";
import { minute, startOfDay } from "@repo/definition/time";
import { action, field, query, refused } from "pakshi";

import { orNotFound, orRefuse, readProject, refusals } from "../command/answers";
import { inventory, type Edit } from "../installation/project-capacity";
import { openAsAdministrator, onlyWith } from "../people/people";
import { hasChanged, save } from "../people/save";
import {
  active,
  capacity,
  guardPolicy,
  installation,
  organizationSlots,
  projectCapacity,
  readPolicy,
} from "../projects/admission";
import { privateLimits, projectFields, trialLimits } from "../projects/limits";
import { site } from "../site";

export const openProjectCapacity = query({
  signedIn: true,
  input: { name: field.text() },
  run: ({ account, input }) =>
    readProject(account, input.name, "site.read", async ({ id, organizationId }) => {
      const { projects, previews, projectLimits } = site.system.data;
      const [policy, own, project, count, total, sites, organization] = await Promise.all([
        readPolicy(),
        projectLimits.get({ target: id }),
        projects.get({ id }),
        previews.count({ where: { projectId: id } }),
        previews.count(),
        projects.count(),
        organizationSlots(organizationId),
      ]);
      if (!project) throw hasChanged();
      const now = site.now().getTime();
      const defaults = policy?.settings ?? null;
      const { exception, ...limits } = projectCapacity(
        project,
        count,
        defaults,
        own?.settings ?? null,
        now,
      );
      // Site capacity follows the project. Only the operator sees previous owners' attempt counts.
      const visible = (key: "previewHour" | "deployMinute" | "deployHour") => {
        const reading = limits[key];
        return reading.until !== null && project[key]?.ownership !== project.ownership
          ? { ...reading, used: null }
          : reading;
      };
      const shared = capacity(total, defaults?.previews ?? null);
      const previewsLeft = Math.min(
        limits.sitePreviews.remaining ?? 0,
        limits.previewHour.remaining ?? 0,
        shared.remaining ?? Infinity,
      );
      return {
        sitePreviews: limits.sitePreviews,
        deployMinute: visible("deployMinute"),
        deployHour: visible("deployHour"),
        previewHour: visible("previewHour"),
        previewsLeft,
        checked: now,
        expires: exception?.expires ?? null,
        organization: defaults?.organization ?? null,
        organizationFull: capacity(organization, defaults?.organization ?? null).remaining === 0,
        sitesFull: capacity(sites, defaults?.sites ?? null).remaining === 0,
        previewsFull: shared.remaining === 0,
      };
    }),
});

type Report = Awaited<ReturnType<typeof inventory>>["report"];

// New attempts can continue during review until they change which work would stop.
function impact({ installation, previews, sites }: Report) {
  return hashOf(
    JSON.stringify([
      installation.remaining === 0,
      previews.remaining === 0,
      sites.map(
        ({
          id,
          organizationId,
          ownership,
          exception,
          owned,
          sitePreviews,
          previewHour,
          deployMinute,
          deployHour,
        }) => [
          id,
          organizationId,
          ownership,
          exception?.expires ?? null,
          ...[owned, sitePreviews, previewHour, deployMinute, deployHour].map(
            (one) => one.remaining === 0,
          ),
        ],
      ),
    ]),
  );
}

export const readProjectLimits = query({
  signedIn: true,
  run: async ({ account }) => {
    const { right } = await orNotFound(openAsAdministrator(account));
    const [{ report }, { items }] = await Promise.all([
      inventory(),
      site.system.data.projectChanges.list({ orderBy: { revision: "desc" }, limit: 10 }),
    ]);
    if ((await orNotFound(openAsAdministrator(account))).right.id !== right.id) throw hasChanged();
    return {
      ...report,
      profiles: { private: privateLimits, trial: trialLimits },
      history: items.map(({ revision, target, after, reason, by, createdAt }) => ({
        revision,
        target,
        after,
        reason,
        by,
        at: createdAt.getTime(),
      })),
    };
  },
});

export const reviewProjectLimits = action({
  signedIn: true,
  refresh: false,
  input: {
    kind: field.select({
      options: ["private", "trial", "defaults", "exception", "inherit", "undo"],
    }),
    revision: field.number({ min: 0 }),
    reason: field.text({ maxLength: 500 }),
    projectId: field.text({ optional: true }),
    expires: field.date({ optional: true }),
    ...projectFields,
  },
  refusals,
  run: ({ account, input, refuse }) =>
    orRefuse(refuse, async () => {
      const by = await openAsAdministrator(account);
      const {
        revision,
        kind,
        projectId,
        expires,
        sites,
        organization,
        previews,
        reason: given,
        ...fields
      } = input;
      const reason = given.trim();
      const now = site.now().getTime();
      if (!reason) throw new Refused({ reason: "Give a reason for the change." });
      let edit: Edit;
      if (kind === "undo") {
        const last = await site.system.data.projectChanges.get({ revision });
        if (!last) throw hasChanged();
        edit = { target: last.target, after: active(last.before, now) };
      } else if (kind === "exception" || kind === "inherit") {
        if (!projectId || projectId === installation) throw hasChanged();
        const { sitePreviews, previewHour, deployMinute, deployHour } = fields;
        const until = expires === null ? null : startOfDay(expires, "UTC");
        if (kind === "exception" && until !== null && until <= now)
          throw new Refused({ reason: "Choose a future expiry date in UTC." });
        if (
          kind === "exception" &&
          [sitePreviews, previewHour, deployMinute, deployHour].every((value) => value === null)
        )
          throw new Refused({ reason: "Set at least one site limit." });
        edit = {
          target: projectId,
          after:
            kind === "inherit"
              ? null
              : {
                  profile: kind,
                  sites: null,
                  organization: null,
                  previews: null,
                  sitePreviews,
                  previewHour,
                  deployMinute,
                  deployHour,
                  expires: until,
                },
        };
      } else {
        const limits =
          kind === "defaults"
            ? {
                sites,
                organization,
                previews,
                sitePreviews: fields.sitePreviews ?? privateLimits.sitePreviews,
                previewHour: fields.previewHour ?? privateLimits.previewHour,
                deployMinute: fields.deployMinute ?? privateLimits.deployMinute,
                deployHour: fields.deployHour ?? privateLimits.deployHour,
              }
            : kind === "private"
              ? privateLimits
              : trialLimits;
        edit = {
          target: installation,
          after: { profile: kind === "defaults" ? "custom" : kind, ...limits, expires: null },
        };
      }
      const { report, before } = await inventory(edit, now);
      if (revision !== report.revision) throw hasChanged();
      const token = crypto.randomUUID();
      await save(by, (data) =>
        data.projectReviews.upsert(
          { grant: by.right.id },
          {
            ...edit,
            before,
            token,
            revision,
            reason,
            until: new Date(report.checked + 10 * minute),
            impact: impact(report),
          },
        ),
      );
      return { ...report, ...edit, reason, token };
    }),
});

export const applyProjectLimits = action({
  signedIn: true,
  refresh: false,
  input: { token: field.text() },
  refusals,
  run: ({ account, input: { token }, refuse }) =>
    orRefuse(refuse, async () => {
      const { right, actor } = await openAsAdministrator(account);
      const { projectReviews, projectChanges } = site.system.data;
      const grant = right.id;
      const receipt = async () => {
        const change = await projectChanges.get({ id: token });
        return change?.grant === grant
          ? ({ kind: "applied", revision: change.revision } as const)
          : ({ kind: "stale" } as const);
      };
      const review = await projectReviews.get({ grant });
      if (review?.token !== token) return receipt();
      const { before, after, target, reason } = review;
      const now = site.now().getTime();
      if (
        review.after !== active(review.after, now) ||
        review.before !== active(review.before, now)
      )
        return receipt();
      const { report, policy } = await inventory(review, now);
      if (
        review.revision !== report.revision ||
        review.until.getTime() <= report.checked ||
        review.impact !== impact(report)
      )
        return receipt();
      const revision = report.revision + 1;
      try {
        await site.system.batch(
          (data) => {
            onlyWith(data, right);
            data.projectReviews.delete(review.id, {
              forever: true,
              if: { version: review.version },
            });
            guardPolicy(data, policy, {
              revision,
              settings: target === installation ? after : (policy?.settings ?? null),
            });
            if (target !== installation)
              data.projectLimits.upsert(
                { target },
                { settings: after, changed: new Date(report.checked) },
              );
            data.projectChanges.create(
              {
                target,
                before,
                after,
                revision,
                reason,
                by: actor.email,
                actor: actor.accountId,
                grant,
              },
              { id: token },
            );
          },
          { ifAccountsActive: [{ id: actor.accountId }] },
        );
      } catch (error) {
        if (!refused(error, "condition", "duplicate", "not_found")) throw error;
        return receipt();
      }
      return { kind: "applied", revision } as const;
    }),
});
