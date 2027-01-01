import { Refused } from "@repo/cloud-contract";
import { emailMeters, workflowMeters, isWorkflowMeter } from "@repo/cloud-contract/limits";
import type { SearchEdit, SearchRequest } from "@repo/cloud-projects";
import { startOfDay } from "@repo/definition/time";
import { action, field, query } from "pakshi";
import { z } from "zod";

import { orNotFound, orRefuse, refusals } from "../command/answers";
import { holds, openAsAdministrator } from "../people/people";
import { authorize, hasChanged, save, type By } from "../people/save";
import { openPlatform } from "../platform";
import { site } from "../site";

const meters = ["search", "audio", "storage", ...emailMeters, ...workflowMeters] as const;
export type AllowanceMeter = (typeof meters)[number];

async function allowances(by: By, request: SearchRequest, meter: AllowanceMeter) {
  // A recoverable deletion keeps its host assignment until the platform confirms removal.
  const projects = await site.system.data.projects.all({
    orderBy: { name: "asc" },
    include: { organization: true },
  });
  const inventory = projects.map(({ id: projectId, organizationId, ownership }) => ({
    projectId,
    organizationId,
    ownership,
  }));
  const { accountId } = by.actor;
  const args = [
    { accountId, grant: by.right.id },
    inventory,
    request,
    request.kind === "apply" ? authorize(() => save(by, () => {})) : () => holds(by.right),
  ] as const;
  const platform = openPlatform();
  function requestLimits() {
    if (meter === "storage") return platform.storageAllowances(...args);
    if (meter === "audio") return platform.audioAllowances(...args);
    if (meter === "search") return platform.searchAllowances(...args);
    if (isWorkflowMeter(meter)) return platform.workflowAllowances(meter, ...args);
    return platform.mailAllowances(meter, ...args);
  }
  const result = await requestLimits();
  const names = projects.map(({ id, name, organization }) => ({
    id,
    name,
    organization: organization?.name,
  }));
  const actors =
    result.kind === "current"
      ? await Promise.all(
          [...new Set(result.history.map((change) => change.accountId))].map(async (id) => ({
            id,
            email: (await site.system.accounts.get({ id }))?.email,
          })),
        )
      : [];
  if ((await openAsAdministrator({ id: accountId })).right.id !== by.right.id) throw hasChanged();
  return { result, names, actors };
}

const meter = field.select({ options: meters });

export const readAllowances = query({
  signedIn: true,
  input: { meter },
  run: async ({ account, input }) => {
    const { result, names, actors } = await orNotFound(
      openAsAdministrator(account).then((by) => allowances(by, { kind: "read" }, input.meter)),
    );
    if (result.kind !== "current") throw hasChanged();
    return { ...result, names, actors };
  },
});

const ceiling = field.number({ optional: true, min: 0 });

export const reviewAllowances = action({
  signedIn: true,
  refresh: false,
  input: {
    meter,
    revision: field.number({ min: 0 }),
    kind: field.select({ options: ["defaults", "exception", "inherit", "undo"] }),
    installation: ceiling,
    organization: ceiling,
    site: ceiling,
    previews: ceiling,
    projectId: field.text({ optional: true }),
    expires: field.date({ optional: true }),
    reason: field.text({ maxLength: 500 }),
  },
  refusals,
  run: ({ account, input, refuse }) =>
    orRefuse(refuse, async () => {
      const by = await openAsAdministrator(account);
      const { revision, kind, installation, organization, site: limit, projectId } = input;
      const reason = input.reason.trim();
      if (!reason) throw new Refused({ reason: "Give a reason for the change." });
      const storage = input.meter === "storage" ? { previews: input.previews } : {};
      let edit: SearchEdit;
      if (kind === "defaults") edit = { kind, installation, organization, site: limit, ...storage };
      else if (kind === "undo") edit = { kind };
      else {
        if (!projectId || !z.uuid().safeParse(projectId).success) throw hasChanged();
        if (kind === "inherit") edit = { kind, projectId };
        else {
          const expires = input.expires === null ? null : startOfDay(input.expires, "UTC");
          if (expires !== null && expires <= site.now().getTime())
            throw new Refused({ reason: "Choose a future expiry date in UTC." });
          edit = { kind, projectId, limit, expires, ...storage };
        }
      }
      const { result, names } = await allowances(
        by,
        {
          kind: "review",
          revision,
          edit,
          reason,
        },
        input.meter,
      );
      if (result.kind !== "review") throw hasChanged();
      return { ...result, names };
    }),
});

export const applyAllowances = action({
  signedIn: true,
  refresh: false,
  input: { meter, token: field.text() },
  refusals,
  run: ({ account, input, refuse }) =>
    orRefuse(refuse, async () => {
      const by = await openAsAdministrator(account);
      if (!z.uuid().safeParse(input.token).success) throw hasChanged();
      const { result } = await allowances(by, { kind: "apply", token: input.token }, input.meter);
      if (result.kind !== "applied") return { kind: "stale" } as const;
      return result;
    }),
});
